// Argument patterns compete by severity. Tool-only rules are defaults, ordered by literal tool length.
// A default entry (index -1) carries the settings default and never competes with explicit rules.

import { existsSync, lstatSync, readFileSync } from "node:fs";
import { lstat, mkdtemp, readdir, readFile, readlink, realpath, rm, stat, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { dirname, isAbsolute, join, parse, sep } from "node:path";
import { BRAND } from "../brand.generated.ts";
import { CONFIG_DIR_NAME } from "../config.ts";
import type { ExtensionContext, ToolCallEvent, ToolCallEventResult } from "../core/extensions/types.ts";
import { SettingsManager } from "../core/settings-manager.ts";
import type { Settings } from "../core/settings-schema.ts";
import {
	applyEditsToNormalizedContent,
	applyReplacementsToOriginal,
	type Edit,
	normalizeToLF,
} from "../core/tools/edit-diff.ts";
import { findExisting, localEntry, readCandidates, resolveToCwd } from "../core/tools/path-utils.ts";
import { isLocalPath, resolvePath } from "../utils/paths.ts";
import { splitBom, stripBom } from "../utils/text.ts";
import type { HostServices } from "./host-services.ts";
import { getParentTools } from "./parent-tool-check.ts";
import { isCredentialAlias, protectCredentials, setSearchPolicy } from "./search-exclusions.ts";
import { allowanceTexts, hiddenCommandNames, restrictionTexts } from "./shell-simple.ts";

/** Settings that select commands, load resources, enable tools or grant project code trust. */
export const CODE_LEADING_SETTINGS = [
	"externalEditor",
	"shellPath",
	"defaultProjectTrust",
	"shellCommandPrefix",
	"npmCommand",
	"selfUpdateCommand",
	"packages",
	"extensions",
	"skills",
	"prompts",
	"themes",
	"enableSkillCommands",
	"defaultTools",
	"codemode",
	"theme",
] as const satisfies readonly (keyof Settings)[];

/** Settings that name files or folders of extensions, packages, skills and prompts, wherever they are. */
export const CODE_PATH_SETTINGS = [
	"extensions",
	"packages",
	"skills",
	"prompts",
] as const satisfies readonly (keyof Settings)[];

export type PermissionAction = "allow" | "ask" | "deny";

export interface PermissionRule {
	/** Zero-based settings rule index; -1 is the default action. */
	index: number;
	tool: string;
	match?: string;
	action: PermissionAction;
}

const DEFAULT_CONFIRM_SECONDS = 300;
const TIMEOUT_SETTING = "permissions.confirmTimeoutSeconds";

function confirmSeconds(raw: unknown, problems: string[]): number {
	if (!isRecord(raw) || raw.confirmTimeoutSeconds === undefined) return DEFAULT_CONFIRM_SECONDS;
	const seconds = raw.confirmTimeoutSeconds;
	if (typeof seconds === "number" && Number.isInteger(seconds) && seconds >= 5 && seconds <= 3600) return seconds;
	problems.push(`${TIMEOUT_SETTING} must be an integer from 5 to 3600; using ${DEFAULT_CONFIRM_SECONDS}`);
	return DEFAULT_CONFIRM_SECONDS;
}

/** Checks the untrusted permissions settings section, keeping valid rules and reporting invalid entries. */
export function parsePermissionRules(raw: unknown): { rules: PermissionRule[]; problems: string[] } {
	const rules: PermissionRule[] = [];
	const problems: string[] = [];
	if (raw === undefined) return { rules, problems };
	if (!isRecord(raw)) return { rules, problems: ["permissions must be an object"] };
	if (Object.keys(raw).some((key) => !["default", "rules", "confirmTimeoutSeconds"].includes(key)))
		problems.push("permissions contains an unknown field");
	if (raw.default !== undefined) {
		if (isAction(raw.default)) rules.push({ index: -1, tool: "*", action: raw.default });
		else problems.push("permissions.default must be allow, ask, or deny");
	}
	if (raw.rules !== undefined) {
		if (!Array.isArray(raw.rules)) problems.push("permissions.rules must be an array");
		else {
			for (const [index, rule] of raw.rules.entries()) {
				if (
					!isRecord(rule) ||
					Object.keys(rule).some((key) => !["tool", "match", "action"].includes(key)) ||
					typeof rule.tool !== "string" ||
					!rule.tool.trim() ||
					(rule.match !== undefined && (typeof rule.match !== "string" || !rule.match.trim())) ||
					!isAction(rule.action)
				) {
					problems.push(
						`permissions.rules[${index}] must contain only a nonempty tool, optional nonempty match, and a valid action`,
					);
					continue;
				}
				const { match, action } = rule;
				const tool = rule.tool.trim();
				rules.push({ index, tool, match, action });
				// Spaces around a pattern must not switch a restriction off. An allow stays as written: a path may end in one.
				const trimmed = match?.trim();
				if (action !== "allow" && trimmed !== match) rules.push({ index, tool, match: trimmed, action });
			}
		}
	}
	if (problems.some((problem) => problem.startsWith("permissions.rules["))) {
		for (const rule of rules) {
			if (rule.action === "allow") rule.action = "ask";
		}
		const fallback = rules.find((rule) => rule.index === -1);
		if (fallback) {
			if (fallback.action !== "deny") fallback.action = "ask";
		} else rules.push({ index: -1, tool: "*", action: "ask" });
	}
	return { rules, problems };
}

const STRICTNESS = { allow: 0, ask: 1, deny: 2 };

/** Selects the strictest matching argument rule, then a tool default, then the configured default. */
export function decidePermission(
	rules: readonly PermissionRule[],
	call: { tool: string; text: string },
	includeRead = false,
): { action: PermissionAction; rule: PermissionRule | undefined } {
	let winner: PermissionRule | undefined;
	let fallback: PermissionAction = "allow";
	let aliases: string[] | undefined;
	for (const rule of rules) {
		if (rule.index === -1) {
			fallback = rule.action;
			continue;
		}
		if (!glob(rule.tool, call.tool) && !(includeRead && rule.action !== "allow" && glob(rule.tool, "read"))) continue;
		if (
			rule.match !== undefined &&
			!glob(
				rule.match,
				call.text,
				rule.action !== "allow" || (rule.match === "*" && (call.tool === "bash" || call.tool === "powershell")),
			)
		) {
			if (rule.action === "allow" || !["read", "write", "edit", "grep", "find", "ls"].includes(call.tool)) continue;
			const pattern = protectedKey(rule.match);
			aliases ??= pathKeys(call.text);
			if (!aliases.some((key) => glob(pattern, key, true))) continue;
		}
		if (!winner || specificity(rule, winner) > 0) winner = rule;
	}
	return { action: winner?.action ?? fallback, rule: winner };
}

/** The longest call text an approval dialog shows; a longer call under an ask rule is refused. */
const CONFIRM_LIMIT = 8000;

type FinalToolCheck = (event: ToolCallEvent) => Promise<ToolCallEventResult | undefined>;

const finalChecks = new WeakMap<object, FinalToolCheck>();

/**
 * Names the check the engine runs after every tool-call handler of a session, on the arguments that will really
 * run: a handler that ran after the first check may have changed them. Keyed by the session's manager.
 */
export function setFinalToolCheck(session: object, check: FinalToolCheck): void {
	finalChecks.set(session, check);
}

/** The session's final check, when permission rules are installed for it. */
export function getFinalToolCheck(session: object): FinalToolCheck | undefined {
	return finalChecks.get(session);
}

/** Builds the engine's first tool-call handler. A block must be returned before any layer hook runs. */
export function createPermissionGate(host: HostServices): {
	check(event: ToolCallEvent, context: ExtensionContext): Promise<ToolCallEventResult | undefined>;
	recheck(event: ToolCallEvent, context: ExtensionContext): Promise<ToolCallEventResult | undefined>;
	problems(): string[];
	registerSearch(session: object): void;
} {
	const raw = host.settings.section("permissions");
	const parsed = parsePermissionRules(raw);
	const policy = searchPolicy(parsed.rules);
	const agentDirs = [...new Set([host.agentDir, join(homedir(), BRAND.configDir, "agent")])];
	const credentials = protectCredentials(agentDirs);
	const projectConfig = ["extensions", "git", "npm"];
	const startup = agentDirs.flatMap((dir) =>
		[
			...projectConfig,
			"engine.json",
			"layers",
			"layer-data",
			"ledger",
			"wake",
			"opened",
			"bin",
			"tmp/extensions",
		].map((name) => join(dir, name)),
	);
	const malformed = parsed.problems.filter((problem) => !problem.startsWith("permissions.rules["));
	// A bad wait duration is diagnostic only, not a malformed rule set.
	const seconds = confirmSeconds(raw, parsed.problems);
	if (parsed.problems.length) {
		host.onSessionStart(() => {
			host.emitOutput({ type: "permission_settings_problem", problems: parsed.problems });
		});
	}
	const checked = new WeakMap<
		ToolCallEvent,
		{
			tool: string;
			input: Record<string, unknown>;
			result: ToolCallEventResult | undefined;
		}
	>();
	async function check(event: ToolCallEvent, context: ExtensionContext): Promise<ToolCallEventResult | undefined> {
		if (/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(event.toolName)) {
			return { block: true, reason: "Permission denied: invalid tool name (control character or line break)" };
		}
		// A child session installs its gate at the first call, not at the parent session's start.
		if (context.sessionManager) setSearchPolicy(context.sessionManager, policy);
		const tool = event.toolName;
		const input = structuredClone(event.input);
		const result = await evaluate(event, context);
		checked.set(event, { tool, input, result });
		return result;
	}
	async function evaluate(event: ToolCallEvent, context: ExtensionContext): Promise<ToolCallEventResult | undefined> {
		if (malformed.length) {
			// The reason is what the user sees: which file, what is wrong where, and how to get going again.
			const fileProblem = host.settings.problem === undefined ? "" : ` (${host.settings.problem})`;
			return {
				block: true,
				reason: `Permission denied: the settings file ${host.settings.path} cannot be used${fileProblem}: ${malformed.join("; ")}. Every tool is refused until it is fixed: correct the JSON in that file, or move the file away to start with default settings, then start a new session.`,
			};
		}
		let texts: string[];
		try {
			texts = await callTexts(event, context.cwd);
		} catch {
			return {
				block: true,
				reason: `Permission denied: cannot resolve ${event.toolName} call; check path or arguments`,
			};
		}
		const shell = event.toolName === "bash" || event.toolName === "powershell";
		const writing = ["write", "edit"].includes(event.toolName);
		const reading = ["read", "grep", "find", "ls"].includes(event.toolName);
		let review: Review | undefined;
		if (writing || reading) {
			const protectedPaths = writing
				? [
						...credentials,
						...startup,
						...projectConfig.map((name) => join(context.cwd, CONFIG_DIR_NAME, name)),
						host.settings.path,
						...host.settings.layers.paths,
						...host.settings.layers.trusted,
						...(host.protectedLayerPaths?.() ?? []),
					]
				: credentials;
			if (isCredentialAlias(texts.at(-1)!))
				return { block: true, reason: `Permission denied: protected engine path for ${event.toolName}` };
			const keys = texts.flatMap(pathKeys);
			for (const path of protectedPaths) {
				const resolved = await resolveExistingPath(path);
				if ([path, resolved].map(protectedKey).some((target) => keys.some((key) => inside(key, target))))
					return { block: true, reason: `Permission denied: protected engine path for ${event.toolName}` };
			}
			if (writing) {
				review =
					(await requiredReview(keys, agentDirs, context.cwd)) ??
					(await configuredReview(texts.at(-1)!, keys, agentDirs, context.cwd));
				if (review && keys.length > texts.length)
					return { block: true, reason: "Permission denied: protected file fork" };
			}
		}
		const search = ["grep", "find", "ls"].includes(event.toolName);
		const parts = shell ? allowanceTexts(event.toolName, texts[0]) : texts;
		// Only a tool-wide grant can cover uncertain syntax. A literal * includes newlines here.
		const applicable = parts
			? parsed.rules
			: parsed.rules.filter((rule) => rule.action !== "allow" || rule.match === undefined || rule.match === "*");
		const calls = parts ?? texts;
		let decision = decidePermission(applicable, { tool: event.toolName, text: calls[0] }, search);
		for (const text of calls.slice(1)) {
			const next = decidePermission(applicable, { tool: event.toolName, text }, search);
			if (STRICTNESS[next.action] > STRICTNESS[decision.action]) decision = next;
		}
		// The results of a tool that took the name of a built-in search pass no filter.
		const replaced =
			search &&
			context.sessionManager &&
			getParentTools(context.sessionManager)?.overrides().includes(event.toolName);
		const refusesSearch = replaced ? mayContainDeniedPath : refusesSearchOf;
		const restricting = parsed.rules.filter(
			(rule) =>
				rule.match !== undefined &&
				rule.action !== "allow" &&
				(glob(rule.tool, event.toolName) || (search && glob(rule.tool, "read"))),
		);
		// The arguments of a tool that is not built in say nothing about their kind: each value is compared.
		const added = !shell && !writing && !reading && restricting.length > 0;
		const values = added ? await valueTexts(event.input, context.cwd) : { texts: [], keys: [], complete: true };
		const restrictions = shell ? [...restrictionTexts(texts[0])] : values.texts;
		// Set when the deciding restriction was not seen to match, but could match a value that was not looked at.
		let unchecked = false;
		for (const rule of restricting) {
			if (STRICTNESS[rule.action] <= STRICTNESS[decision.action]) continue;
			const pattern = rule.match!;
			const folded = protectedKey(pattern);
			const matches =
				restrictions.some((text) => glob(pattern, text, true)) ||
				values.keys.some((key) => glob(folded, key, true)) ||
				(search && texts.some((text) => refusesSearch(text, pattern)));
			if (!matches && values.complete) continue;
			decision = { action: rule.action, rule };
			unchecked = !matches;
		}
		// A restriction that names the shell tool cannot see a command whose name the shell builds at run time: such a
		// call asks, every time. A rule for tool "*" alone leaves shell calls as they were.
		const hidden =
			shell &&
			STRICTNESS[decision.action] < STRICTNESS.ask &&
			parsed.rules.some(
				(rule) =>
					rule.action !== "allow" &&
					rule.match !== undefined &&
					/[^*?]/u.test(rule.tool) &&
					glob(rule.tool, event.toolName),
			)
				? hiddenCommandNames(event.toolName, texts[0])[0]
				: undefined;
		if (hidden !== undefined) decision = { action: "ask", rule: undefined };
		// A literal allow must name the actual reviewed file, not just a symlink pointing to it.
		if (review && decision.action === "allow") {
			const exact =
				review !== "settings" &&
				review !== "mcp" &&
				parsed.rules.some(
					(rule) =>
						rule.action === "allow" &&
						rule.match === texts.at(-1) &&
						rule.match !== undefined &&
						!/[*?]/u.test(rule.match) &&
						glob(rule.tool, event.toolName),
				);
			if (!exact) decision = { action: "ask", rule: undefined };
		}
		const { action, rule } = decision;
		if (action === "allow") return undefined;
		// Only a question can be answered this way: a denied call never gets here with "ask".
		if (action === "ask" && shell && (await host.approvesShell?.())) return undefined;
		const source =
			review && action === "ask"
				? `protected ${review} file (ask)`
				: hidden !== undefined
					? "an unknown command name (ask)"
					: rule
						? `rule [${rule.index}] (${action})${unchecked ? `: the arguments could not be checked completely (more than ${VALUE_DEPTH} levels or ${VALUE_COUNT} different strings)` : ""}`
						: `default (${action})`;
		if (action === "ask") {
			if (
				!context.hasUI ||
				context.mode === "print" ||
				context.mode === "json" ||
				(context.mode === "rpc" && (process.stdin.destroyed || process.stdin.readableEnded))
			) {
				const unknown =
					hidden === undefined
						? ""
						: `; the command name in ${JSON.stringify(hidden.slice(0, 80))} could not be determined, write the command name literally`;
				return {
					block: true,
					reason: `Permission denied for ${event.toolName} by ${source}: no screen was available${unknown}`,
				};
			}
			const ask: Approval = (message) => requestApproval(context, event.toolName, source, seconds, message);
			if (writing) return confirmChange(event, texts, review, ask);
			const text = texts.join("\n");
			const guidance = shell ? "; save the script to a file and run it" : "";
			// The user approves what the dialog shows. A call too long to show whole is not put up with a part
			// hidden: it is refused, and the model can ask again with something that can be read.
			if (text.length > CONFIRM_LIMIT) {
				return {
					block: true,
					reason: `Permission denied for ${event.toolName} by ${source}: the call is ${text.length} characters long, too long to show for approval (limit ${CONFIRM_LIMIT})${guidance}`,
				};
			}
			if (
				/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test((event.toolName + text).replaceAll("\n", "")) ||
				event.toolName.includes("\n") ||
				text.split("\n").length > 80
			) {
				return {
					block: true,
					reason: `Permission denied: unsafe controls or too many lines for approval${guidance}`,
				};
			}
			return ask(markBlankRuns(showHidden(text)));
		}
		return { block: true, reason: `Permission denied for ${event.toolName} by ${source}` };
	}
	return {
		problems: () => [...parsed.problems],
		registerSearch: (session) => setSearchPolicy(session, policy),
		check,
		async recheck(event, context) {
			const previous = checked.get(event);
			if (previous && previous.tool === event.toolName && equalInput(previous.input, event.input))
				return previous.result;
			return check(event, context);
		},
	};
}

// A not-yet-created component cannot be canonicalized by realpath. Reserve aliases too, even on a
// case-sensitive volume: ignore case, normalization, trailing dots/spaces and Windows stream suffixes.
function protectedKey(path: string): string {
	return path
		.replace(/\p{Default_Ignorable_Code_Point}/gu, "")
		.normalize("NFKC")
		.toUpperCase()
		.toLowerCase()
		.split(sep)
		.map((part, index) => (index === 0 ? part : part.split(":", 1)[0].replace(/[. ]+$/u, "")))
		.join(sep);
}

// Retain the fork spelling as well: a directory named rsrc can have its own restrictions.
function pathKeys(path: string): string[] {
	const key = protectedKey(path);
	const marker = key.indexOf(`${sep}..namedfork${sep}`);
	if (marker !== -1) return [key, key.slice(0, marker)];
	return key.endsWith(`${sep}rsrc`) ? [key, dirname(key)] : [key];
}

function inside(key: string, root: string): boolean {
	return key === root || key.startsWith(root.endsWith(sep) ? root : `${root}${sep}`);
}

type Review = "instruction" | "settings" | "mcp" | "configured";

const CONTEXT_FILES = ["AGENTS.override.md", "AGENTS.md", "AGENTS.MD", "CLAUDE.md", "CLAUDE.MD"];
const REVIEWED_SETTINGS = { "mcp.json": "mcp", "settings.json": "settings" } as const;

/** Settings require review even through an instruction symlink, independent of any allow rule. */
async function requiredReview(keys: string[], agentDirs: string[], cwd: string): Promise<Review | undefined> {
	const roots = [...agentDirs, join(cwd, CONFIG_DIR_NAME)];
	for (const root of roots) {
		for (const [name, kind] of Object.entries(REVIEWED_SETTINGS)) {
			const path = join(root, name);
			if (keys.includes(protectedKey(path)) || keys.includes(protectedKey(await resolveExistingPath(path))))
				return kind;
		}
	}
	// A folder below can be the working folder of a later session. Its skills and settings are reviewed; its
	// ordinary instruction files are not, since projects write those for their packages.
	const below = [cwd, await resolveExistingPath(cwd)]
		.map(protectedKey)
		.flatMap((root) => keys.filter((key) => inside(key, root)).map((key) => key.slice(root.length)));
	for (const [name, kind] of Object.entries(REVIEWED_SETTINGS)) {
		const suffix = protectedKey(join(sep, CONFIG_DIR_NAME, name));
		if (below.some((key) => key.endsWith(suffix))) return kind;
	}
	const skills = [".agents", CONFIG_DIR_NAME].map((name) => protectedKey(join(sep, name, "skills", sep)));
	if (below.some((key) => skills.some((folder) => key.includes(folder)))) return "instruction";
	const folders = roots.flatMap((root) => ["skills", "prompts"].map((name) => join(root, name)));
	folders.push(join(process.env.HOME || homedir(), ".agents", "skills"));
	// Context discovery walks to the filesystem root. Project .agents discovery stops at the first repo, but the
	// marker that ends it can be created and removed, so every ancestor's skills are reviewed.
	const contexts = new Set(roots);
	for (let dir = cwd; ; dir = dirname(dir)) {
		contexts.add(dir);
		folders.push(join(dir, ".agents", "skills"));
		if (dirname(dir) === dir) break;
	}
	for (const folder of folders) {
		for (const target of [protectedKey(folder), protectedKey(await resolveExistingPath(folder))]) {
			if (keys.some((key) => inside(key, target))) return "instruction";
		}
		for (const target of (await linkedInstructions(folder)).map(protectedKey)) {
			if (keys.some((key) => inside(key, target))) return "instruction";
		}
	}
	for (const root of contexts) {
		// Resolve a shared parent once, but follow each individual link even when its target is missing.
		const resolved = await resolveExistingPath(root);
		const names = roots.includes(root) ? [...CONTEXT_FILES, "SYSTEM.md", "APPEND_SYSTEM.md"] : CONTEXT_FILES;
		for (const name of names) {
			const path = join(root, name);
			if (keys.includes(protectedKey(path)) || keys.includes(protectedKey(join(resolved, name))))
				return "instruction";
			if (
				lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() &&
				keys.includes(protectedKey(await resolveExistingPath(path)))
			)
				return "instruction";
		}
	}
	return undefined;
}

/**
 * Where the links inside a skill or prompt folder lead, walked as the skill loader does: hidden names and
 * node_modules are skipped, and nothing below a folder that holds a SKILL.md file is a skill of its own.
 */
async function linkedInstructions(folder: string): Promise<string[]> {
	const targets: string[] = [];
	const seen = new Set<string>();
	const pending = [await resolveExistingPath(folder)];
	while (pending.length) {
		const dir = pending.pop()!;
		if (seen.has(dir)) continue;
		seen.add(dir);
		// What cannot be listed (missing, a file, no access) has no links the loader could follow either.
		const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
		const skill = entries.find((entry) => entry.name === "SKILL.md");
		const last =
			skill &&
			(await stat(join(dir, skill.name)).then(
				(info) => info.isFile(),
				() => false,
			));
		for (const entry of last ? [skill] : entries) {
			if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
			const path = join(dir, entry.name);
			if (entry.isDirectory()) pending.push(path);
			if (!entry.isSymbolicLink()) continue;
			// A link that leads in a circle or through a closed folder names nothing that could be loaded.
			const target = await resolveExistingPath(path).catch(() => undefined);
			if (target === undefined) continue;
			targets.push(target);
			pending.push(target);
		}
	}
	return targets;
}

/** Files under a path the settings name are reviewed when they really are outside the working folder. */
async function configuredReview(
	target: string,
	keys: string[],
	agentDirs: string[],
	cwd: string,
): Promise<Review | undefined> {
	if (inside(protectedKey(target), protectedKey(await resolveExistingPath(cwd)))) return undefined;
	for (const path of configuredPaths(agentDirs, cwd)) {
		// A path that cannot be looked up is still compared as written.
		const resolved = await resolveExistingPath(path).catch(() => path);
		if ([path, resolved].map(protectedKey).some((root) => keys.some((key) => inside(key, root)))) return "configured";
	}
	return undefined;
}

/** The local paths named by the settings files as they are now, resolved as the package manager resolves them. */
function configuredPaths(agentDirs: string[], cwd: string): Set<string> {
	const paths = new Set<string>();
	const projectDir = join(cwd, CONFIG_DIR_NAME);
	for (const agentDir of agentDirs) {
		const bases = { global: agentDir, project: projectDir };
		// Only reads: the settings lock is for writers, and a check must not wait for it or create it.
		const settings = SettingsManager.fromStorage({
			withLock(scope, read) {
				const file = join(bases[scope], "settings.json");
				read(existsSync(file) ? readFileSync(file, "utf8") : undefined);
			},
		});
		for (const [values, base] of [
			[settings.getGlobalSettings(), bases.global],
			[settings.getProjectSettings(), bases.project],
		] as const) {
			for (const key of CODE_PATH_SETTINGS) {
				// The settings files are a trust boundary: their values are not checked when they are loaded.
				const entries: unknown = values[key];
				if (!Array.isArray(entries)) continue;
				for (const entry of entries) {
					const source: unknown = isRecord(entry) ? entry.source : entry;
					if (typeof source !== "string") continue;
					// Outside packages, an entry with a sign or a wildcard filters resources and names no path.
					if (key === "packages" ? !isLocalPath(source) : /^[!+-]|[*?]/u.test(source)) continue;
					try {
						paths.add(resolvePath(source, base, { trim: true }));
					} catch {
						// An invalid file: URL names nothing that could be loaded.
					}
				}
			}
		}
	}
	return paths;
}

type Approval = (message: string) => Promise<ToolCallEventResult | undefined>;

/** A single winner ends the wait. Aborting also deletes the RPC dispatcher's pending response entry. */
async function requestApproval(
	context: ExtensionContext,
	tool: string,
	source: string,
	seconds: number,
	message: string,
): Promise<ToolCallEventResult | undefined> {
	const title = `Allow ${tool}?`;
	const reason = `Permission denied for ${tool} by ${source}`;
	if (context.mode !== "rpc") return (await context.ui.confirm(title, message)) ? undefined : { block: true, reason };
	const input = process.stdin;
	const closed = { block: true, reason: `${reason}: RPC connection closed` };
	if (input.destroyed || input.readableEnded || process.stdout.destroyed) return closed;
	const controller = new AbortController();
	const wait = Promise.withResolvers<ToolCallEventResult | undefined>();
	const disconnect = () => wait.resolve(closed);
	const timer = setTimeout(
		() =>
			wait.resolve({ block: true, reason: `${reason}: no answer within ${seconds} seconds (${TIMEOUT_SETTING})` }),
		seconds * 1000,
	);
	input.once("end", disconnect);
	input.once("close", disconnect);
	input.once("error", disconnect);
	process.stdout.once("close", disconnect);
	process.once("disconnect", disconnect);
	try {
		context.ui
			.confirm(title, message, { signal: controller.signal, timeout: seconds * 1000 })
			.then((approved) => wait.resolve(approved ? undefined : { block: true, reason }), disconnect);
		return await wait.promise;
	} finally {
		clearTimeout(timer);
		input.off("end", disconnect);
		input.off("close", disconnect);
		input.off("error", disconnect);
		process.stdout.off("close", disconnect);
		process.off("disconnect", disconnect);
		controller.abort();
	}
}

/** Show the exact proposed fragments; use the editor's replacement algorithm for the settings comparison. */
async function confirmChange(
	event: ToolCallEvent,
	paths: string[],
	review: Review | undefined,
	ask: Approval,
): Promise<ToolCallEventResult | undefined> {
	const input: Record<string, unknown> = event.input;
	const path = paths.at(-1)!;
	let text: string;
	const edits: Edit[] = [];
	if (event.toolName === "write") {
		if (typeof input.content !== "string")
			return { block: true, reason: "Permission denied: cannot preview invalid file change" };
		text = input.content;
	} else {
		// Tool-call inputs are a wire boundary. The built-in tool normally prepares legacy edits before the gate.
		const changes: unknown[] = Array.isArray(input.edits) ? input.edits : [input];
		for (const change of changes) {
			if (!isRecord(change) || typeof change.oldText !== "string" || typeof change.newText !== "string")
				return { block: true, reason: "Permission denied: cannot preview invalid file change" };
			edits.push({ oldText: change.oldText, newText: change.newText });
		}
		if (!edits.length) return { block: true, reason: "Permission denied: cannot preview invalid file change" };
		text = edits
			.map(
				({ oldText, newText }, index) =>
					`Old ${index + 1}:\n- ${oldText.replaceAll("\n", "\n- ")}\nNew ${index + 1}:\n+ ${newText.replaceAll("\n", "\n+ ")}`,
			)
			.join("\n");
	}
	const heading = paths.map((name) => visibleText(name, true)).join("\n");
	const settings = review === "settings" || review === "mcp" ? await settingsChanges(path, text, edits, review) : "";
	const lines = text.split("\n");
	const visible = visibleText(text, false);
	const hidden = Array.from(text.replaceAll("\r\n", "\n").matchAll(HIDDEN), ([char]) => char).filter(
		(char) => char !== "\n" && char !== "\t",
	);
	const names = [...new Set(hidden)].map(codePoint);
	const named = names.length ? ` (${names.slice(0, 8).join(" ")}${names.length > 8 ? " ..." : ""})` : "";
	const fragments = edits.length ? edits.flatMap(({ oldText, newText }) => [oldText, newText]) : [text];
	const lineCount = fragments.reduce((total, fragment) => total + fragment.split("\n").length, 0);
	const bytes = fragments.reduce((total, fragment) => total + Buffer.byteLength(fragment), 0);
	const description = `${heading}\n${settings}${edits.length ? "Edit fragments: " : ""}${lineCount} lines, ${bytes} bytes\nInvisible/control characters: ${hidden.length}${named}\n`;
	if (lines.length <= 80 && description.length + visible.length <= CONFIRM_LIMIT)
		return ask(description + markBlankRuns(visible));
	// The dialog supports no paging. Use a fresh private directory and remove even on cancellation or errors.
	const directory = await mkdtemp(join(tmpdir(), "change-review-"));
	try {
		const file = join(directory, "change.txt");
		await writeFile(file, visible, { mode: 0o600, flag: "wx" });
		const rendered = visible.split("\n");
		const count = Math.min(12, Math.floor(rendered.length / 2));
		const head = (count ? rendered.slice(0, count).join("\n") : visible).slice(0, 2600);
		const tail = (count ? rendered.slice(-count).join("\n") : visible).slice(-2600);
		const omitted = visible.slice(head.length, -tail.length || undefined);
		const skipped = Math.max(0, omitted.split("\n").length - 2);
		const gap = `middle ${skipped} lines left out; ${Buffer.byteLength(omitted)} UTF-8 bytes left out of the displayed text`;
		return await ask(`${description}Full text: ${visibleText(file, true)}\n${head}\n[${gap}]\n${tail}`);
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
}

// Characters a screen shows as nothing or as a blank: controls, format characters, separators, fillers, variation
// selectors and every space other than the ordinary one.
const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800]|(?! )\p{Zs}/gu;

function codePoint(char: string): string {
	return `\\u{${char.codePointAt(0)!.toString(16)}}`;
}

function showHidden(text: string): string {
	return text.replace(HIDDEN, (char) => (char === "\n" ? char : codePoint(char)));
}

function visibleText(text: string, singleLine: boolean): string {
	const shown = showHidden(text.replaceAll("\\", "\\\\"));
	return singleLine ? shown.replaceAll("\n", codePoint("\n")) : shown;
}

/** Replaces three or more blank lines and 32 or more spaces by their count, so they cannot push text off the screen. */
function markBlankRuns(text: string): string {
	const lines: string[] = [];
	let blank: string[] = [];
	const flush = () => {
		if (blank.length < 3) lines.push(...blank);
		else lines.push(`[${blank.length} blank lines]`);
		blank = [];
	};
	for (const line of text.split("\n")) {
		if (line.trim() === "") {
			blank.push(line);
			continue;
		}
		flush();
		lines.push(line);
	}
	flush();
	return lines.join("\n").replace(/ {32,}/gu, (spaces) => `[${spaces.length} spaces]`);
}

async function settingsChanges(path: string, text: string, edits: Edit[], kind: "settings" | "mcp"): Promise<string> {
	try {
		const info = await stat(path).catch((error: unknown) => {
			if (isRecord(error) && error.code === "ENOENT") return undefined;
			throw error;
		});
		if (info && (!info.isFile() || info.size > 1024 * 1024)) throw new Error("Not a small settings file");
		const original = info ? await readFile(path, "utf8") : "{}";
		const before: unknown = JSON.parse(stripBom(original));
		let updated = text;
		if (edits.length) {
			const { text: content } = splitBom(original);
			const normalized = normalizeToLF(content);
			const { newContent, replacements } = applyEditsToNormalizedContent(normalized, edits, path);
			updated = normalized === content ? newContent : applyReplacementsToOriginal(content, replacements);
		}
		const after: unknown = JSON.parse(stripBom(updated));
		if (isRecord(before) && isRecord(after)) {
			// A merge can change inherited settings without changing any of the visible own keys.
			if (
				["__proto__", "constructor", "prototype"].some(
					(key) => Object.hasOwn(before, key) || Object.hasOwn(after, key),
				)
			)
				throw new Error("Cannot compare special settings keys");
			if (kind === "mcp") {
				const oldServers = before.mcpServers === undefined ? {} : before.mcpServers;
				const newServers = after.mcpServers === undefined ? {} : after.mcpServers;
				if (!isRecord(oldServers) || !isRecord(newServers)) throw new Error("Invalid MCP server list");
				const names = new Set([...Object.keys(oldServers), ...Object.keys(newServers)]);
				const changed = [...names].filter(
					(name) =>
						!Object.hasOwn(oldServers, name) ||
						!Object.hasOwn(newServers, name) ||
						!equalInput(oldServers[name], newServers[name]),
				);
				const summary: string[] = [];
				if (changed.length) {
					const labels = changed.map((name) => `"${visibleText(name, true).replaceAll('"', '\\"')}"`);
					summary.push(`mcpServers: ${labels.join(", ")}`);
				}
				if (before.autoEnableCodemode !== after.autoEnableCodemode) summary.push("autoEnableCodemode");
				return `Code-loading settings: ${summary.join("; ") || "none changed"}\n`;
			}
			const changed = CODE_LEADING_SETTINGS.filter((key) => !equalInput(before[key], after[key]));
			return `Code-loading settings: ${changed.join(", ") || "none changed"}\n`;
		}
	} catch {
		// Invalid JSON or an unmatched edit must not make the approval look benign.
	}
	const keys = kind === "mcp" ? ["mcpServers", "autoEnableCodemode"] : CODE_LEADING_SETTINGS;
	return `Cannot compare settings. Check all code-loading keys: ${keys.join(", ")}\n`;
}

function equalInput(left: unknown, right: unknown): boolean {
	if (left === right) return true;
	if (Array.isArray(left) && Array.isArray(right)) {
		return left.length === right.length && left.every((value, index) => equalInput(value, right[index]));
	}
	if (!isRecord(left) || !isRecord(right)) return false;
	const keys = Object.keys(left);
	return (
		keys.length === Object.keys(right).length &&
		keys.every((key) => Object.hasOwn(right, key) && equalInput(left[key], right[key]))
	);
}

/** Read restrictions also apply to names. A matching allow for a different tool cannot cancel a read deny. */
function searchPolicy(rules: readonly PermissionRule[]) {
	const policies: Parameters<typeof setSearchPolicy>[1] = {};
	for (const tool of ["grep", "find", "ls"] as const) {
		const applicable = rules.filter((rule) => glob(rule.tool, tool) || glob(rule.tool, "read"));
		if (!applicable.some((rule) => rule.action !== "allow")) continue;
		policies[tool] = {
			allows: (text) => decidePermission(applicable, { tool, text }, true).action === "allow",
			covers: (root) =>
				applicable.some(
					(rule) =>
						rule.action !== "allow" && (rule.match === undefined || mayContainDeniedPath(root, rule.match)),
				),
		};
	}
	return policies;
}

/**
 * A pattern with a leading wildcard names no place, so every folder may contain what it means. Such a rule refuses only
 * the folders it covers itself; what it means elsewhere is left out of the results (see `searchPolicy`).
 */
function refusesSearchOf(root: string, pattern: string): boolean {
	const folded = protectedKey(pattern);
	if (!/^[*?]/u.test(folded)) return mayContainDeniedPath(root, pattern);
	const key = protectedKey(root);
	return glob(folded, key, true) || glob(folded, key.endsWith(sep) ? key : `${key}${sep}`, true);
}

function mayContainDeniedPath(root: string, pattern: string): boolean {
	const prefix = protectedKey(pattern).split(/[*?]/u)[0];
	const key = protectedKey(root);
	const directory = key.endsWith(sep) ? key : `${key}${sep}`;
	return prefix.startsWith(directory) || directory.startsWith(prefix);
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isAction(value: unknown): value is PermissionAction {
	return value === "allow" || value === "ask" || value === "deny";
}

function specificity(left: PermissionRule, right: PermissionRule): number {
	const severity = STRICTNESS[left.action] - STRICTNESS[right.action];
	return (
		Number(left.match !== undefined) - Number(right.match !== undefined) ||
		(left.match !== undefined && severity) ||
		(left.tool + (left.match ?? "")).replace(/[*?]/g, "").length -
			(right.tool + (right.match ?? "")).replace(/[*?]/g, "").length ||
		severity
	);
}

// Only * and ? are special. Advance the most recent star on mismatch rather than exploring every
// allocation across multiple stars. For a fixed rule the work is linear in the untrusted call text.
function glob(pattern: string, text: string, acrossLines = false): boolean {
	if (!pattern.includes("*") && !pattern.includes("?")) return pattern === text;
	const tokens = Array.from(pattern);
	const input = Array.from(text);
	const wildcard = (char: string) => acrossLines || (char !== "\n" && char !== "\r");
	let token = 0;
	let cursor = 0;
	let star = -1;
	let consumed = 0;
	while (cursor < input.length) {
		const next = tokens[token];
		if (next === "*") {
			star = token++;
			consumed = cursor;
		} else if (next === input[cursor] || (next === "?" && wildcard(input[cursor]))) {
			token++;
			cursor++;
		} else if (star !== -1 && wildcard(input[consumed])) {
			token = star + 1;
			cursor = ++consumed;
		} else return false;
	}
	while (tokens[token] === "*") token++;
	return token === tokens.length;
}

async function callTexts(event: ToolCallEvent, cwd: string): Promise<string[]> {
	// Tool-call arguments are a wire boundary, including arguments to custom tools named like built-ins.
	const input: Record<string, unknown> = event.input;
	if (event.toolName === "bash" || event.toolName === "powershell") {
		if (typeof input.command !== "string") throw new Error("command must be a string");
		return [input.command];
	}
	if (["read", "write", "edit", "ls", "grep", "find"].includes(event.toolName)) {
		if (input.path !== undefined && typeof input.path !== "string") throw new Error("path must be a string");
		// Reading and writing tools must name their file: without a path only the working folder would be judged
		// while a tool registered under one of these names could act on a path it takes under another key.
		if (input.path === undefined && ["read", "write", "edit"].includes(event.toolName))
			throw new Error("path is required");
		// Every current file tool has exactly one path argument, named path; none has a destination.
		const spelling = input.path ?? ".";
		const lookup =
			event.toolName === "write" ? undefined : await findExisting(readCandidates(spelling, cwd), localEntry);
		if (lookup?.kind === "failed") throw lookup.error;
		const path = lookup?.candidate.absolutePath ?? resolveToCwd(spelling, cwd);
		return [...new Set([resolveToCwd(spelling, cwd), path, await resolveExistingPath(path)])];
	}
	return [JSON.stringify(sortedJson(input))];
}

const VALUE_DEPTH = 64;
const VALUE_COUNT = 10_000;

/** Longer than any path the supported systems open. */
const PATH_LENGTH = 4096;

/** Whether the last word of an argument's name says that its value is a path. */
function namesPath(field: string): boolean {
	const words = field.replace(/([a-z\d])([A-Z])/gu, "$1_$2").toLowerCase();
	return /(?:^|[^a-z])(?:paths?|files?|file_?names?|folders?|dirs?|directory|directories)$/u.test(words);
}

/**
 * The different strings anywhere in a call's arguments, object keys included, each with whether its field is named
 * like a path. `complete` is false when a value lies deeper than VALUE_DEPTH or VALUE_COUNT strings were exceeded.
 */
function argumentStrings(input: unknown): { strings: Map<string, boolean>; complete: boolean } {
	const strings = new Map<string, boolean>();
	const pending = [{ value: input, depth: 0, path: false }];
	let complete = true;
	const add = (text: string, path: boolean) => {
		if (strings.size < VALUE_COUNT || strings.has(text)) strings.set(text, path || strings.get(text) === true);
		else complete = false;
	};
	while (pending.length) {
		const { value, depth, path } = pending.pop()!;
		if (typeof value === "string") add(value, path);
		if (typeof value !== "object" || value === null) continue;
		const children = Object.entries(value);
		if (depth === VALUE_DEPTH) {
			if (children.length) complete = false;
			continue;
		}
		const list = Array.isArray(value);
		for (const [key, child] of children) {
			if (!list) add(key, path);
			pending.push({ value: child, depth: depth + 1, path: list ? path : namesPath(key) });
		}
	}
	return { strings, complete };
}

/** The argument strings as given and, for those that can be a path, where they lead (`keys` in folded form). */
async function valueTexts(
	input: unknown,
	cwd: string,
): Promise<{ texts: string[]; keys: string[]; complete: boolean }> {
	const { strings, complete } = argumentStrings(input);
	const paths: string[] = [];
	for (const [text, field] of strings) {
		const value = text.replace(/^file:\/\//iu, "file://");
		if (value === "" || (/^[a-z][a-z\d+.-]*:\/\//iu.test(value) && !value.startsWith("file://"))) continue;
		try {
			const path = resolveToCwd(value, cwd);
			const named = field || /^[~.]/u.test(value) || value.includes("/") || value.includes(sep);
			// Any word can be a bare file name: it counts as one when an entry of that name exists.
			if (!named) await lstat(path);
			paths.push(path);
			// Measured after `./` and the like are gone; looking up every part of a long text would take too long.
			if (path.length <= PATH_LENGTH) paths.push(await resolveExistingPath(path));
		} catch {
			// Any text can look like a path. One that cannot be looked up is compared by its spelling alone.
		}
	}
	return { texts: [...strings.keys(), ...paths], keys: paths.flatMap(pathKeys), complete };
}

/**
 * The real location a path stands for, also when it does not exist yet: links are followed, including a link
 * whose target is missing (a write through it would create that target), and the part that does not exist is
 * appended to the deepest existing folder.
 */
async function resolveExistingPath(target: string): Promise<string> {
	let path = parse(target).root;
	const pending = target.slice(path.length).split(sep);
	let hops = 0;
	while (pending.length) {
		const part = pending.shift()!;
		if (part === "" || part === ".") continue;
		if (part === "..") {
			path = dirname(path);
			continue;
		}
		const next = join(path, part);
		try {
			const link = await readlink(next);
			if (++hops > 40) throw new Error(`too many levels of symbolic links: ${target}`);
			if (isAbsolute(link)) path = parse(link).root;
			pending.unshift(...(isAbsolute(link) ? link.slice(parse(link).root.length) : link).split(sep));
		} catch (error) {
			if (!isRecord(error) || !["ENOENT", "EINVAL", "UNKNOWN"].includes(String(error.code))) throw error;
			path = await realpath(next).catch((failure: unknown) => {
				if (isRecord(failure) && failure.code === "ENOENT") return next;
				throw failure;
			});
		}
	}
	return path;
}

function sortedJson(value: unknown): unknown {
	if (Array.isArray(value)) return value.map(sortedJson);
	if (!isRecord(value)) return value;
	return Object.fromEntries(
		Object.keys(value)
			.sort()
			.map((key) => [key, sortedJson(value[key])]),
	);
}
