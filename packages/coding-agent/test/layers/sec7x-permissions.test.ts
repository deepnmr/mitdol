// Rule spelling, argument values of added tools, reviewed paths and the text shown for approval.
// vitest: isolated (the layer host registers credential identities and process listeners)
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	fauxAssistantMessage,
	fauxToolCall,
	type JsonObject,
	registerFauxProvider,
} from "@earendil-works/pi-ai/compat";
import { afterEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import { CONFIG_DIR_NAME, ENV_AGENT_DIR } from "../../src/config.ts";
import { createAgentSessionFromServices, createAgentSessionServices } from "../../src/core/agent-session-runtime.ts";
import { AuthStorage } from "../../src/core/auth-storage.ts";
import type { ExtensionContext, ExtensionUIContext } from "../../src/core/extensions/types.ts";
import { ModelRuntime } from "../../src/core/model-runtime.ts";
import type { ResolvedPaths } from "../../src/core/package-manager.ts";
import { SessionManager } from "../../src/core/session-manager.ts";
import type { Settings } from "../../src/core/settings-schema.ts";
import { createMcpToolDefinition } from "../../src/extensions/mcp/tools.ts";
import { createLayersExtension } from "../../src/layers/host.ts";
import type { HostServices } from "../../src/layers/host-services.ts";
import { CODE_PATH_SETTINGS, createPermissionGate, parsePermissionRules } from "../../src/layers/permissions.ts";

const cleanups: (() => void | Promise<void>)[] = [];
afterEach(async () => {
	while (cleanups.length) await cleanups.pop()?.();
});

function folders() {
	const home = realpathSync(mkdtempSync(join(tmpdir(), "permission-values-")));
	cleanups.push(() => rmSync(home, { recursive: true, force: true }));
	vi.stubEnv("HOME", home);
	const parent = join(home, "project");
	const cwd = join(parent, "src");
	const agentDir = join(home, "agent");
	for (const path of [agentDir, cwd]) mkdirSync(path, { recursive: true });
	return { home, parent, cwd, agentDir };
}

function fixture() {
	const dirs = folders();
	const messages: string[] = [];
	function checker(raw: unknown = {}, interactive = false) {
		const gate = createPermissionGate({
			agentDir: dirs.agentDir,
			settings: {
				section: () => raw,
				path: join(dirs.agentDir, "engine.json"),
				layers: { paths: [], trusted: [] },
			},
			onSessionStart() {},
		} as unknown as HostServices);
		const context = {
			cwd: dirs.cwd,
			mode: interactive ? "tui" : "print",
			hasUI: interactive,
			ui: {
				async confirm(_: string, message: string) {
					messages.push(message);
					return true;
				},
			},
		} as unknown as ExtensionContext;
		return (toolName: string, input: Record<string, unknown>) =>
			gate.check({ type: "tool_call", toolCallId: "check", toolName, input }, context);
	}
	return { ...dirs, messages, checker };
}

/** A real session with the layer host and one MCP tool; `call` lets the model make one tool call. */
async function session(permissions: unknown, settings: Partial<Settings> = {}, confirm?: () => Promise<boolean>) {
	const dirs = folders();
	const { cwd, agentDir } = dirs;
	vi.stubEnv(ENV_AGENT_DIR, agentDir);
	writeFileSync(join(agentDir, "engine.json"), JSON.stringify({ permissions }));
	writeFileSync(join(agentDir, "settings.json"), JSON.stringify(settings));
	const faux = registerFauxProvider();
	cleanups.push(() => faux.unregister());
	const auth = AuthStorage.inMemory();
	const model = faux.getModel();
	await auth.modify(model.provider, async () => ({ type: "api_key", key: "faux-key" }));
	const modelRuntime = await ModelRuntime.create({ credentials: auth, modelsPath: join(agentDir, "models.json") });
	cleanups.push(() => modelRuntime.dispose());
	modelRuntime.registerProvider(model.provider, { baseUrl: model.baseUrl, api: model.api, models: [model] });
	const callTool = vi.fn(async () => ({ content: [{ type: "text" as const, text: "server answered" }] }));
	const services = await createAgentSessionServices({
		cwd,
		agentDir,
		modelRuntime,
		resourceLoaderOptions: {
			noExtensions: true,
			noSkills: true,
			noPromptTemplates: true,
			noThemes: true,
			extensionFactories: [
				createLayersExtension(),
				(pi) =>
					pi.registerTool(
						createMcpToolDefinition({
							server: "files",
							tool: { name: "fetch", inputSchema: { type: "object" } },
							name: "mcp__files__fetch",
							exposure: "direct",
							namespace: { name: "mcp__files", description: "files" },
							timeoutMs: 1000,
							getClient: async () => ({ callTool }),
						}),
					),
			],
		},
	});
	const created = await createAgentSessionFromServices({
		services,
		sessionManager: SessionManager.inMemory(cwd),
		model,
	});
	cleanups.push(async () => {
		await created.session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" });
		await created.session.dispose();
	});
	await created.session.bindExtensions(
		confirm ? { uiContext: { confirm } as unknown as ExtensionUIContext, mode: "tui" } : {},
	);
	async function call(tool: string, input: JsonObject) {
		let sent = "";
		faux.setResponses([
			fauxAssistantMessage(fauxToolCall(tool, input), { stopReason: "toolUse" }),
			(transcript) => {
				sent = JSON.stringify(transcript.messages.findLast((message) => message.role === "toolResult")?.content);
				return fauxAssistantMessage("done");
			},
		]);
		await created.session.prompt("go");
		return sent;
	}
	return { ...dirs, session: created.session, callTool, call };
}

describe("rule spelling", () => {
	it("140-1 a restriction with surrounding spaces still applies, and an allow gets no wider", async () => {
		const { checker } = fixture();
		const rules = [{ tool: "bash ", action: "deny" }];
		expect(parsePermissionRules({ rules }).problems).toEqual([]);
		expect((await checker({ rules })("bash", { command: "echo x" }))?.reason).toContain("rule [0] (deny)");
		for (const action of ["deny", "ask"]) {
			const check = checker({ rules: [{ tool: "bash", match: " rm * ", action }] });
			expect((await check("bash", { command: "rm x" }))?.reason).toContain(`rule [0] (${action})`);
			expect(await check("bash", { command: "echo x" })).toBeUndefined();
		}
		const allow = checker({ default: "deny", rules: [{ tool: "custom ", match: '{"a":1} ', action: "allow" }] });
		expect((await allow("custom", { a: 1 }))?.block).toBe(true);
	});
});

describe("argument values of added tools", () => {
	it("162-1 a path deny stops an MCP call that carries the path in a nested field", async () => {
		const host = await session({
			rules: [{ tool: "*", match: "*/project/secrets/*", action: "deny" }],
		});
		const secret = join(host.parent, "secrets", "x");
		for (const value of [
			secret,
			"../secrets/x",
			"../other/../SECRETS/x",
			`file://${secret}`,
			"~/project/secrets/x",
		]) {
			const sent = await host.call("mcp__files__fetch", { options: { sources: [{ from: value }] } });
			expect.soft(sent, value).toContain("Permission denied for mcp__files__fetch by rule [0] (deny)");
		}
		expect(host.callTool).not.toHaveBeenCalled();
		const sent = await host.call("mcp__files__fetch", { options: { sources: [{ from: "../public/x" }] } });
		expect(sent).toContain("server answered");
		expect(host.callTool).toHaveBeenCalledTimes(1);
	});

	it("162-1 compares deny and ask with each value, follows links and never widens an allow", async () => {
		const { cwd, parent, checker } = fixture();
		mkdirSync(join(parent, "secrets"));
		symlinkSync(join(parent, "secrets"), join(cwd, "link"), "dir");
		const match = join(parent, "secrets", "*");
		for (const action of ["deny", "ask"]) {
			const check = checker({ rules: [{ tool: "layer_*", match, action }] });
			expect((await check("layer_read", { a: [["link/new"]] }))?.reason).toContain(`(${action})`);
			for (const input of [
				{ a: "plain words" },
				{ a: "https://example.com/project/secrets/x" },
				{ a: 1, b: null },
				{},
			])
				expect(await check("layer_read", input)).toBeUndefined();
			expect(await check("other", { a: join(parent, "secrets", "x") })).toBeUndefined();
		}
		const commands = checker({ rules: [{ tool: "*", match: "rm *", action: "deny" }] });
		expect((await commands("monitor", { run: { command: "rm -rf x" } }))?.block).toBe(true);
		const allow = checker({ default: "deny", rules: [{ tool: "*", match, action: "allow" }] });
		expect((await allow("layer_read", { a: join(parent, "secrets", "x") }))?.block).toBe(true);
	});

	it("162-1 a value that cannot be looked up is compared by its text and refuses nothing else", async () => {
		const { cwd, checker } = fixture();
		symlinkSync("loop", join(cwd, "loop"));
		const check = checker({ rules: [{ tool: "*", match: "/nowhere/*", action: "deny" }] });
		for (const a of ["./loop/x", "./a\u0000b", "file://%zz", `/${"x".repeat(5000)}`])
			expect(await check("layer_read", { a })).toBeUndefined();
	});

	it("162-1 walks at most 64 levels and 10000 strings", async () => {
		const { checker } = fixture();
		const check = checker({ rules: [{ tool: "*", match: "/work/secrets/*", action: "deny" }] });
		const wrapPath = (depth: number): unknown => (depth === 0 ? "/work/secrets/x" : [wrapPath(depth - 1)]);
		const nested = (depth: number) => ({ value: wrapPath(depth) });
		const padded = (count: number) => ({ value: [...Array<string>(count).fill("a"), "/work/secrets/x"] });
		expect((await check("layer_read", nested(63)))?.block).toBe(true);
		expect((await check("layer_read", nested(64)))?.block).toBe(true);
		expect((await check("layer_read", padded(9999)))?.block).toBe(true);
		expect((await check("layer_read", padded(10_000)))?.block).toBe(true);
	});
});

describe("reviewed paths", () => {
	it("151-2 a .git entry made in the working folder does not end the skill folder review", async () => {
		const { cwd, parent, checker } = fixture();
		const check = checker();
		const path = join(parent, ".agents", "skills", "x", "SKILL.md");
		expect((await check("write", { path, content: "note" }))?.reason).toContain("instruction file (ask)");
		mkdirSync(join(cwd, ".git"));
		expect((await check("write", { path, content: "note" }))?.reason).toContain("instruction file (ask)");
	});

	it("151-3 nested skills and settings ask, ordinary nested instruction files do not", async () => {
		const { cwd, checker } = fixture();
		const check = checker({ rules: [{ tool: "*", match: "*", action: "allow" }] });
		for (const base of ["sub", "a/b/c"]) {
			const skill = join(cwd, base, ".agents", "skills", "x", "SKILL.md");
			const settings = join(cwd, base, CONFIG_DIR_NAME, "settings.json");
			expect((await check("write", { path: skill, content: "" }))?.reason).toContain("instruction file (ask)");
			expect((await check("write", { path: settings, content: "{}" }))?.reason).toContain("settings file (ask)");
			for (const name of [
				"AGENTS.md",
				"CLAUDE.md",
				"settings.json",
				".agents/note.md",
				`${CONFIG_DIR_NAME}/note.md`,
			])
				expect(await check("write", { path: join(cwd, base, name), content: "" }), name).toBeUndefined();
			const exact = checker({
				rules: [skill, settings].map((match) => ({ tool: "write", match, action: "allow" })),
			});
			expect(await exact("write", { path: skill, content: "" })).toBeUndefined();
			expect((await exact("write", { path: settings, content: "{}" }))?.block).toBe(true);
		}
	});

	it("020-1 lists every setting that names extension, package, skill or prompt paths", () => {
		// The package manager's resource kinds, plus the packages that carry them. Themes hold colours, not code or
		// instructions. A new resource kind fails the type check here until it is classified.
		expectTypeOf<Exclude<keyof ResolvedPaths, "installFailures">>().toEqualTypeOf<
			Exclude<(typeof CODE_PATH_SETTINGS)[number], "packages"> | "themes"
		>();
		const source = readFileSync(new URL("../../src/core/package-manager.ts", import.meta.url), "utf8");
		const read = [...source.matchAll(/\b(?:global|project)Settings\.(\w+) \?\? \[\]/gu)].map((match) => match[1]);
		expect([...CODE_PATH_SETTINGS, "themes"].sort()).toEqual([...new Set(read)].sort());
		expect(CODE_PATH_SETTINGS).toHaveLength(4);
	});

	it("020-1 a configured extension outside the working folder is confirmed in a real session", async () => {
		const confirm = vi.fn(async () => false);
		const host = await session({}, { extensions: ["../tools/extension"] }, confirm);
		const path = join(host.home, "tools", "extension", "index.ts");
		expect(await host.call("write", { path, content: "x" })).toContain("protected configured file (ask)");
		expect(confirm).toHaveBeenCalledTimes(1);
		const other = join(host.home, "tools", "other.ts");
		expect(await host.call("write", { path: other, content: "x" })).toContain("Successfully wrote");
		expect(confirm).toHaveBeenCalledTimes(1);
	});

	it("020-1 covers every key, both settings files, links and exact grants, only outside the working folder", async () => {
		const { home, parent, cwd, agentDir, checker } = fixture();
		const project = join(cwd, CONFIG_DIR_NAME);
		mkdirSync(project);
		mkdirSync(join(home, "real"));
		mkdirSync(join(cwd, "own"));
		symlinkSync(join(home, "real"), join(home, "link"), "dir");
		symlinkSync(join(cwd, "own"), join(home, "inward"), "dir");
		writeFileSync(
			join(agentDir, "settings.json"),
			JSON.stringify({
				extensions: [join(home, "ext.ts"), join(cwd, "local"), `!${join(home, "off.ts")}`, 7],
				packages: ["~/pack", { source: "../pack2" }, "npm:thing", "https://example.com/a/b"],
				skills: { customDirectories: [join(home, "link"), join(home, "inward")] },
				prompts: `file://${join(home, "text")}`,
			}),
		);
		writeFileSync(join(project, "settings.json"), JSON.stringify({ prompts: ["../../prompts"] }));
		const check = checker();
		const asked = [
			join(home, "ext.ts"),
			join(home, "pack", "deep", "a.ts"),
			join(home, "pack2", "a.ts"),
			join(home, "link", "SKILL.md"),
			join(home, "real", "SKILL.md"),
			join(parent, "prompts", "a.md"),
		];
		for (const path of asked) {
			for (const tool of ["write", "edit"]) {
				const reason = (await check(tool, { path, content: "" }))?.reason;
				expect.soft(reason, path).toContain("protected configured file (ask): no screen was available");
			}
		}
		for (const path of [
			join(cwd, "local", "a.ts"),
			join(home, "inward", "a.md"),
			join(home, "off.ts"),
			join(home, "ext.tsx"),
			join(home, "text", "a.md"),
		])
			expect.soft(await check("write", { path, content: "" }), path).toBeUndefined();
		const grant = (match: string) => checker({ rules: [{ tool: "write", match, action: "allow" }] });
		expect(await grant(asked[0])("write", { path: asked[0], content: "" })).toBeUndefined();
		expect((await grant(join(home, "*"))("write", { path: asked[0], content: "" }))?.block).toBe(true);
	});
});

describe("approval text", () => {
	it("149-1 shows blank characters by code point and counts long blank runs", async () => {
		const { checker, messages } = fixture();
		const check = checker({ default: "ask" }, true);
		const command = `echo ok\u3164\u00a0\u2800${"\n".repeat(71)}rm x${" ".repeat(60)}; rm y`;
		expect(await check("bash", { command })).toBeUndefined();
		expect(messages[0]).toBe("echo ok\\u{3164}\\u{a0}\\u{2800}\n[70 blank lines]\nrm x[60 spaces]; rm y");
		const ordinary = 'git commit -m "fix \\n \u2764"\n\n\tx'.replace("\t", "        ");
		await check("bash", { command: ordinary });
		expect(messages[1]).toBe(ordinary);
		expect(await check("bash", { command: "echo \u2764\ufe0f" })).toBeUndefined();
		expect(messages[2]).toBe("echo \u2764\\u{fe0f}");
		await check("layer_send", { text: `a${" ".repeat(40)}b\u115f` });
		expect(messages[3]).toBe('{"text":"a[40 spaces]b\\u{115f}"}');
	});

	it("149-1 marks blank runs in a file change that is shown whole", async () => {
		const { checker, messages } = fixture();
		const check = checker({ default: "ask" }, true);
		await check("write", { path: "a", content: `first${"\n".repeat(60)}last` });
		expect(messages[0]).toContain("first\n[59 blank lines]\nlast");
	});

	it("156-1 counts and names hidden characters without ordinary tabs and line ends", async () => {
		const { checker, messages } = fixture();
		const check = checker({ default: "ask" }, true);
		const lines = Array.from({ length: 100 }, (_, index) => `\tline ${index}`);
		await check("write", { path: "a", content: lines.join("\r\n") });
		expect(messages[0]).toContain("Invisible/control characters: 0\n");
		lines[50] += "\u202e";
		await check("write", { path: "a", content: lines.join("\r\n") });
		expect(messages[1]).toContain("Invisible/control characters: 1 (\\u{202e})\n");
		lines[50] += "\u3164\ufe0f\ufe0f\r";
		await check("write", { path: "a", content: lines.join("\r\n") });
		expect(messages[2]).toContain("Invisible/control characters: 5 (\\u{202e} \\u{3164} \\u{fe0f} \\u{d})\n");
		const many = Array.from({ length: 12 }, (_, index) => String.fromCodePoint(0xe0100 + index)).join("");
		await check("write", { path: "a", content: many });
		expect(messages[3]).toMatch(/characters: 12 \((\\u\{e010\d\} ){8}\.\.\.\)\n/u);
	});
});

describe("edit under a read restriction", () => {
	it("019-2 tells the model only success or no match; the difference stays in the result details", async () => {
		const host = await session({ rules: [{ tool: "read", action: "deny" }] });
		const path = join(host.cwd, "config.txt");
		writeFileSync(path, "neighbour-above\nAPI_KEY=abc\nneighbour-below\n");
		const done = await host.call("edit", { path, edits: [{ oldText: "API_KEY=", newText: "API_KEY= " }] });
		expect(done).toContain("Successfully replaced 1 block(s)");
		const missed = await host.call("edit", { path, edits: [{ oldText: "OTHER=", newText: "" }] });
		expect(missed).toContain("Could not find");
		for (const sent of [done, missed]) expect(sent).not.toMatch(/neighbour|abc/u);
		const record = host.session.messages.find((message) => message.role === "toolResult");
		expect(JSON.stringify(record?.role === "toolResult" && record.details)).toContain("neighbour-above");
		expect(await host.call("read", { path })).toContain("Permission denied for read");
	});
});
