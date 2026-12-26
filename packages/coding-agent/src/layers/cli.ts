// The engine's layer subcommands: the status report, the capability list, trusting and linking a layer,
// waking a session, and update / rollback. `handleLayerCommand` answers undefined for anything else.

import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, delimiter, dirname, join, resolve } from "node:path";
import { BRAND } from "../brand.generated.ts";
import { productUpdateRestriction } from "../cli/product-update.ts";
import { getAgentDir } from "../config.ts";
import { ENGINE_CAPABILITIES } from "./capabilities.ts";
import { messageOf } from "./diagnostics.ts";
import { discoverLayers } from "./discover.ts";
import { ENGINE_SETTINGS_FILE, isFixedAbsolutePath, loadEngineSettings } from "./engine-settings.ts";
import type { LayerErrorCode } from "./errors.ts";
import { manifestText } from "./manifest.ts";
import { productLayerPaths, productProblem, writeLauncher } from "./product.ts";
import { runRollback, runUpdate } from "./release/rollback.ts";
import { resolveLayers } from "./resolve.ts";
import { ENGINE_API_VERSION } from "./version.ts";
import { runWake } from "./wake.ts";

/** One row of `layers --json`: what would happen to this layer at the next start. */
export interface LayerPlanRow {
	name: string;
	version: string | undefined;
	level: number | undefined;
	levelName: string | undefined;
	source: string;
	state: "ready" | "refused";
	code: LayerErrorCode | undefined;
	message: string | undefined;
}

/** The whole `layers --json` report. */
export interface LayerPlanReport {
	engine: { name: string; version: string; apiVersion: string };
	settings: { path: string; problem: string | undefined };
	layers: LayerPlanRow[];
}

/**
 * Runs a layer subcommand. Returns its exit code, or undefined when `args` is not one. A broken launcher
 * (the product layer cannot be read) still permits repair and inspection commands.
 */
export async function handleLayerCommand(args: readonly string[]): Promise<number | undefined> {
	const [command, ...rest] = args;
	if (command === "layers") return printPlan(rest);
	if (command === "capabilities") return printCapabilities(rest);
	if (command === "rollback") return runRollback(rest);
	if (command === "layer" && rest[0] === "untrust") return changeTrust(rest.slice(1), false);
	if (command !== undefined && ["--version", "-v", "--help", "-h"].includes(command)) return undefined;
	const problem = productProblem();
	if (problem !== undefined) {
		console.error(`The launching layer cannot be used: ${problem}`);
		return 1;
	}
	if (command === "wake") return runWake(rest);
	if (command === "update" && rest.includes("--from")) {
		const restriction = productUpdateRestriction();
		if (restriction) {
			console.error(restriction);
			return 1;
		}
		return runUpdate(rest);
	}
	if (command === "layer" && rest[0] === "trust") return changeTrust(rest.slice(1), true);
	if (command === "layer" && rest[0] === "link") return link(rest.slice(1));
	return undefined;
}

/** The mount plan for the given extra folders, without running any layer code. */
export function planLayers(
	agentDir: string,
	extraPaths: readonly string[],
	trustExtra: boolean,
	cwd: string,
	launcherPaths: readonly string[] = [],
): LayerPlanReport {
	const settings = loadEngineSettings(agentDir);
	const { candidates, unreadable } = discoverLayers(
		{
			agentDir,
			settingsPaths: settings.layers.paths,
			flagPaths: [...extraPaths, ...launcherPaths],
			launcherPaths,
			cwd,
		},
		BRAND.levels.length - 1,
	);
	const trustedFolders = new Set(settings.layers.trusted.filter(isFixedAbsolutePath));
	const extraFolders = new Set(extraPaths.map((path) => realPathOrSame(resolve(cwd, path))));
	// A launcher's own layers are trusted by whoever made the launcher; that says nothing about other folders.
	const launcherFolders = new Set(launcherPaths.filter(isFixedAbsolutePath).map(realPathOrSame));
	const rows: LayerPlanRow[] = unreadable.map((layer) => ({
		name: layer.name ?? layer.source,
		version: undefined,
		level: undefined,
		levelName: undefined,
		source: layer.source,
		state: "refused",
		code: "LAYER_MANIFEST_INVALID",
		message: manifestText(`${layer.reason}: ${layer.message}`),
	}));
	const row = (
		candidate: (typeof candidates)[number],
		code: LayerErrorCode | undefined,
		message: string | undefined,
	): LayerPlanRow => ({
		name: candidate.manifest.name,
		version: candidate.manifest.version,
		level: candidate.manifest.level,
		levelName: BRAND.levels[candidate.manifest.level],
		source: candidate.source,
		state: code === undefined ? "ready" : "refused",
		code,
		message,
	});
	const trusted = candidates.filter((candidate) => {
		if (
			trustedFolders.has(candidate.source) ||
			launcherFolders.has(candidate.source) ||
			(trustExtra && extraFolders.has(candidate.source))
		) {
			return true;
		}
		rows.push(row(candidate, "LAYER_UNTRUSTED", "the folder is not marked as trusted"));
		return false;
	});
	const plan = resolveLayers(trusted, ENGINE_API_VERSION);
	for (const rejection of plan.rejected) rows.push(row(rejection.candidate, rejection.code, rejection.message));
	for (const candidate of plan.order) rows.push(row(candidate, undefined, undefined));
	return {
		engine: { name: BRAND.name, version: BRAND.version, apiVersion: ENGINE_API_VERSION },
		settings: { path: settings.path, problem: settings.problem },
		layers: rows,
	};
}

function printPlan(args: readonly string[]): number {
	const options = parseOptions(args, ["--layer"]);
	if (!options) return 1;
	const extra = (options.values.get("--layer") ?? [])
		.flatMap((value) => value.split(delimiter))
		.filter((path) => path !== "");
	const report = planLayers(
		getAgentDir(),
		extra,
		options.flags.has("--trust-layer"),
		process.cwd(),
		productLayerPaths(),
	);
	if (options.flags.has("--json")) {
		console.log(JSON.stringify(report, null, 2));
		return 0;
	}
	console.log(`${report.engine.name} ${report.engine.version} (layer API ${report.engine.apiVersion})`);
	if (report.settings.problem !== undefined)
		console.log(`settings ${report.settings.path}: ${report.settings.problem}`);
	for (const layer of report.layers) {
		const detail = layer.state === "ready" ? "" : `  ${layer.code}: ${manifestText(layer.message ?? "")}`;
		console.log(
			`${layer.state.padEnd(8)}${manifestText(layer.name)} ${manifestText(layer.version ?? "?")} level ${layer.level ?? "?"}${detail}`,
		);
	}
	if (report.layers.length === 0) console.log("no layers");
	return 0;
}

function printCapabilities(args: readonly string[]): number {
	if (args.includes("--json")) {
		console.log(JSON.stringify({ apiVersion: ENGINE_API_VERSION, capabilities: ENGINE_CAPABILITIES }, null, 2));
		return 0;
	}
	console.log(`layer API ${ENGINE_API_VERSION}`);
	for (const capability of ENGINE_CAPABILITIES) console.log(`${capability.name} ${capability.version}`);
	return 0;
}

/**
 * Adds or removes a layer folder in the trusted list of the engine settings file. Entries are compared by real
 * path on both sides, so a link, a relative spelling or a folder that no longer exists can still be removed.
 * Removing something that is not in the list is an error: the caller must not believe trust was withdrawn.
 */
function changeTrust(args: readonly string[], trust: boolean): number {
	const [path] = args;
	if (path === undefined || (trust && !existsSync(path))) {
		console.error(trust ? "Usage: layer trust <existing layer folder>" : "Usage: layer untrust <layer folder>");
		return 1;
	}
	const folder = realPathOrSame(resolve(path));
	const file = join(getAgentDir(), ENGINE_SETTINGS_FILE);
	let settings: Record<string, unknown> = {};
	if (existsSync(file)) {
		try {
			const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
			if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed))
				throw new Error("not a JSON object");
			settings = parsed as Record<string, unknown>;
		} catch (error) {
			// The file is the user's: it is not rewritten while it cannot be read.
			console.error(`${file}: ${messageOf(error)}`);
			return 1;
		}
	}
	const layers =
		typeof settings.layers === "object" && settings.layers !== null
			? (settings.layers as Record<string, unknown>)
			: {};
	const current = Array.isArray(layers.trusted)
		? layers.trusted.filter((item): item is string => typeof item === "string")
		: [];
	const spellings = new Set([path, resolve(path), realPathOrSame(resolve(path))]);
	const kept = current.filter(
		(item) => ![item, resolve(item), realPathOrSame(resolve(item))].some((spelling) => spellings.has(spelling)),
	);
	if (!trust && kept.length === current.length) {
		console.error(`not in the trusted list: ${folder}; trusted entries: ${current.join(", ")}`);
		return 1;
	}
	settings.layers = { ...layers, trusted: trust ? [...kept, folder] : kept };
	mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
	// A new file under a name nobody can prepare: a link or file planted there is never written through.
	const temporary = `${file}.${randomUUID()}.tmp`;
	try {
		writeFileSync(temporary, `${JSON.stringify(settings, null, "\t")}\n`, { mode: 0o600, flag: "wx" });
		renameSync(temporary, file);
	} finally {
		rmSync(temporary, { force: true });
	}
	console.log(`${trust ? "trusted" : "untrusted"}: ${folder}`);
	return 0;
}

/** `layer link <folder> --bin-dir <folder> [--with <lower layer folder>]...`: writes the layer's launcher. */
function link(args: readonly string[]): number {
	const [layerDir] = args;
	const options = parseOptions(args.slice(1), ["--bin-dir", "--with"]);
	if (!options) return 1;
	const [binDir] = options.values.get("--bin-dir") ?? [];
	const entry = process.argv[1];
	if (layerDir === undefined || layerDir.startsWith("--") || binDir === undefined || entry === undefined) {
		console.error("Usage: layer link <layer folder> --bin-dir <folder> [--with <lower layer folder>]... [--force]");
		return 1;
	}
	try {
		const launcher = writeLauncher(
			layerDir,
			options.values.get("--with") ?? [],
			binDir,
			{
				execPath: process.execPath,
				execArgv: process.execArgv,
				entry: realpathSync(entry),
			},
			options.flags.has("--force"),
		);
		console.log(launcher);
		return 0;
	} catch (error) {
		console.error(messageOf(error));
		return 1;
	}
}

/** Consumes each option value once, before recognizing any following flag. */
function parseOptions(
	args: readonly string[],
	valueOptions: readonly string[],
): { values: Map<string, string[]>; flags: Set<string> } | undefined {
	const values = new Map<string, string[]>();
	const flags = new Set<string>();
	for (let index = 0; index < args.length; index++) {
		const option = args[index]!;
		if (!valueOptions.includes(option)) {
			flags.add(option);
			continue;
		}
		const value = args[++index];
		if (value === undefined || value.startsWith("--")) {
			console.error(`Missing path value for ${option}; prefix a path beginning with -- with ./`);
			return undefined;
		}
		values.set(option, [...(values.get(option) ?? []), value]);
	}
	return { values, flags };
}

function realPathOrSame(path: string): string {
	try {
		return realpathSync(path);
	} catch {
		// Resolve existing ancestors too: a removed child under a symlink still has the same identity.
		const parent = dirname(path);
		return parent === path ? path : join(realPathOrSame(parent), basename(path));
	}
}
