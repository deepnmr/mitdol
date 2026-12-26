// vitest: isolated (exercises the layer host's process rejection listener)
import {
	linkSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/compat";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BRAND } from "../../src/brand.generated.ts";
import {
	CONFIG_DIR_NAME,
	ENV_AGENT_DIR,
	getAuthPath,
	getBinDir,
	getModelsPath,
	getSettingsPath,
} from "../../src/config.ts";
import type { ExtensionContext } from "../../src/core/extensions/types.ts";
import { getExtensionTempFolder } from "../../src/core/package-manager.ts";
import { LAYERS_FOLDER } from "../../src/layers/discover.ts";
import { loadEngineSettings } from "../../src/layers/engine-settings.ts";
import { LEDGER_FOLDER } from "../../src/layers/host.ts";
import type { HostServices } from "../../src/layers/host-services.ts";
import { LAYER_DATA_FOLDER } from "../../src/layers/layer-settings.ts";
import { dispatchLayerRpc } from "../../src/layers/output.ts";
import { createPermissionGate, decidePermission, parsePermissionRules } from "../../src/layers/permissions.ts";
import { wakeInboxDir } from "../../src/layers/wake.ts";
import { hostSession } from "./support/host-session.ts";

const cleanups: (() => void | Promise<void>)[] = [];
afterEach(async () => {
	while (cleanups.length) await cleanups.pop()?.();
	vi.unstubAllEnvs();
});

function fixture(permissions: unknown = {}) {
	const cwd = realpathSync(mkdtempSync(join(tmpdir(), "permissions-")));
	cleanups.push(() => rmSync(cwd, { recursive: true, force: true }));
	const agentDir = join(cwd, "agent");
	mkdirSync(agentDir);
	vi.stubEnv("HOME", cwd);
	vi.stubEnv(ENV_AGENT_DIR, agentDir);
	writeFileSync(join(agentDir, "engine.json"), JSON.stringify({ permissions }));
	const settings = loadEngineSettings(agentDir);
	const gate = createPermissionGate({ agentDir, settings } as HostServices);
	const check = (toolName: string, input: Record<string, unknown>) =>
		gate.check({ type: "tool_call", toolName, toolCallId: "test", input }, { cwd } as ExtensionContext);
	return { cwd, agentDir, settings, check, gate };
}

describe("bounded wildcard matching", () => {
	it.each(["\n", "\r"])("does not let an allow question mark match %j", (line) => {
		const { rules } = parsePermissionRules({
			default: "deny",
			rules: [{ tool: "custom", match: "start?*", action: "allow" }],
		});
		expect(decidePermission(rules, { tool: "custom", text: `start${line}end` }).action).toBe("deny");
		expect(decidePermission(rules, { tool: "custom", text: "start한end" }).action).toBe("allow");
	});
	it("does not compile rule wildcards to backtracking expressions", () => {
		const { rules } = parsePermissionRules({ rules: [{ tool: "custom", match: "*foo*bar*baz*x", action: "deny" }] });
		const regexp = vi.spyOn(globalThis, "RegExp");
		try {
			expect(decidePermission(rules, { tool: "custom", text: "foobarbaz".repeat(10) }).action).toBe("allow");
			expect(regexp.mock.calls.some(([pattern]) => String(pattern).includes("foo"))).toBe(false);
		} finally {
			regexp.mockRestore();
		}
	});
});

describe("inherited rules and safe approvals", () => {
	it.each(["grep", "find", "ls"])("applies read defaults and tool globs to %s", async (tool) => {
		for (const name of ["read", "rea*"]) {
			for (const action of ["deny", "ask"]) {
				const { check } = fixture({ rules: [{ tool: name, action }] });
				expect((await check(tool, { path: "." }))?.reason).toContain(`(${action})`);
			}
		}
	});

	it.each(["\u001b[2J", "\r", "\u202e", "\u200b", "\n".repeat(100)])(
		"never asks for an unsafe display %j",
		async (control) => {
			const { gate, cwd } = fixture({ default: "ask" });
			const confirm = vi.fn(async () => true);
			const ctx = { cwd, hasUI: true, ui: { confirm } } as unknown as ExtensionContext;
			const result = await gate.check(
				{
					type: "tool_call",
					toolName: "bash",
					toolCallId: "display",
					input: { command: `echo ok${control} hidden` },
				},
				ctx,
			);
			expect(result?.block).toBe(true);
			expect(confirm).not.toHaveBeenCalled();
		},
	);
});

describe("argument rules precede tool defaults", () => {
	it.each([
		["read", "/work/project/.env", "deny", "*/.env", "/work/project/*", "deny"],
		["bash", "git push origin main --force", "deny", "*--force*", "git push origin*", "deny"],
		["bash", "git status", "ask", undefined, "git status*", "allow"],
		["bash", "git status", "deny", undefined, "git status*", "allow"],
		["bash", "git status", "deny", "*", "git status*", "deny"],
		["bash", "git push", "ask", "git*", "git push", "ask"],
	] as const)("%s %s: %s %s vs allow %s", (tool, text, action, match, allow, expected) => {
		const rules = [
			{ tool, match, action },
			{ tool, match: allow, action: "allow" },
		];
		for (const order of [rules, rules.toReversed()]) {
			expect(decidePermission(parsePermissionRules({ rules: order }).rules, { tool, text }).action).toBe(expected);
		}
	});

	it("reports the most specific then earliest rule of the winning action", () => {
		const rules = ["*", "git*", "git*"].map((match) => ({ tool: "bash", match, action: "ask" }));
		expect(
			decidePermission(parsePermissionRules({ rules }).rules, { tool: "bash", text: "git status" }).rule?.index,
		).toBe(1);
	});
});

describe("uncertain command text", () => {
	it.each([
		"git status >(cat)",
		"git status <(cat)",
		"(echo ok)",
		"{ echo ok; }",
		"fn() { echo ok; }",
		"if x; then y; fi",
		"for x in y; do z; done",
		"while x; do y; done",
		"case x in x) y;; esac",
		"function f",
		"select x in y",
		"until x; do y; done",
		"coproc echo ok",
		"eval true",
		"exec echo ok",
		"source script",
		". script",
		"$cmd ok",
		`\${cmd} ok`,
		'"$cmd" ok',
		"command $cmd",
		"sudo exec echo ok",
		"git status > out",
		"echo $'test'",
		"timeout 5 echo ok",
	])("only accepts a tool-wide grant for %s", async (command) => {
		const { check } = fixture({ default: "ask", rules: [{ tool: "bash", match: "?*", action: "allow" }] });
		expect((await check("bash", { command }))?.reason).toContain("default (ask)");
		const all = fixture({ default: "ask", rules: [{ tool: "bash", match: "*", action: "allow" }] });
		expect(await all.check("bash", { command })).toBeUndefined();
	});

	it("compares only matching restrictions with the default, preserving quoted arguments", async () => {
		const { check } = fixture({
			rules: [
				{ tool: "bash", match: "git status*", action: "ask" },
				{ tool: "bash", match: "*danger*", action: "deny" },
			],
		});
		expect(await check("bash", { command: "exec echo ok" })).toBeUndefined();
		expect((await check("bash", { command: "git status >(cat)" }))?.reason).toContain("(ask)");
		expect((await check("bash", { command: "git status >(danger)" }))?.reason).toContain("(deny)");
		const strict = fixture({ default: "deny", rules: [{ tool: "bash", match: "git status*", action: "allow" }] });
		expect(await strict.check("bash", { command: `git status '<(cat)' "case"` })).toBeUndefined();
		expect((await strict.check("bash", { command: "git status <(cat)" }))?.block).toBe(true);
	});
});

describe("startup trust roots", () => {
	it("blocks alternate spellings before creation", async () => {
		const { check, agentDir } = fixture();
		for (const name of [
			"LaYeRs/index.ts",
			"ExTeNsIoNs/new.ts",
			"MODELS.JSON",
			"Settings.JSON",
			"ENGINE.json.",
			"auth.json:stream",
		]) {
			expect((await check("write", { path: join(agentDir, name) }))?.block, name).toBe(true);
		}
	});
	it("covers agent and project roots from startup getters, resource discovery, packages and layers", async () => {
		const { cwd, agentDir, settings, check } = fixture();
		// Inventory the loader's actual roots, not a copy of the protection constants. A new root must
		// be protected or explicitly classified as non-executable user content here.
		const roots = new Set(
			[
				getAuthPath(),
				getModelsPath(),
				getSettingsPath(),
				getBinDir(),
				getExtensionTempFolder(agentDir),
				settings.path,
				dirname(wakeInboxDir(agentDir, "test")),
			].map((path) => relative(agentDir, path)),
		);
		for (const name of [LAYERS_FOLDER, LAYER_DATA_FOLDER, LEDGER_FOLDER, "mcp-auth.json"]) roots.add(name);
		const project = new Set<string>();
		for (const source of [
			"config",
			"core/resource-loader",
			"core/package-manager",
			"core/settings-manager",
			"layers/sessions",
		]) {
			const code = readFileSync(new URL(`../../src/${source}.ts`, import.meta.url), "utf8");
			if (source === "core/resource-loader") {
				const names = code.match(/function loadContextFileFromDir.*?const candidates = (\[[^\]]+\])/su);
				expect(names).not.toBeNull();
				for (const name of JSON.parse(names![1])) roots.add(name);
			}
			for (const [, base, name] of code.matchAll(
				/join\((getAgentDir\(\)|this\.agentDir|host\.agentDir|(?:this\.cwd|resolvedCwd), CONFIG_DIR_NAME), "([^"]+)"/gu,
			)) {
				if (["prompts", "skills", "themes", "sessions", "tools"].includes(name)) continue;
				(base.endsWith("CONFIG_DIR_NAME") ? project : roots).add(name);
			}
		}
		expect(project).toEqual(new Set(["git", "npm", "extensions", "settings.json", "SYSTEM.md", "APPEND_SYSTEM.md"]));
		const paths = [
			...[agentDir, join(cwd, BRAND.configDir, "agent")].flatMap((base) =>
				[...roots].map((name) => join(base, name)),
			),
			...[...project].map((name) => join(cwd, CONFIG_DIR_NAME, name)),
		];
		for (const root of paths) {
			const path = /\.(json|md)$/iu.test(root) ? root : join(root, "child");
			for (const tool of ["write", "edit"])
				expect.soft((await check(tool, { path }))?.block, `${tool} ${path}`).toBe(true);
		}
		for (const name of ["layer-data", "ledger", "extensions", "opened"]) {
			expect(await check("read", { path: join(agentDir, name, "child") })).toBeUndefined();
		}
	});

	it.each(["auth.json", "mcp-auth.json", "models.json", "opened-tokens/example.token"])(
		"protects %s and aliases for all file tools",
		async (name) => {
			const { agentDir, cwd, check } = fixture();
			const target = join(agentDir, name);
			mkdirSync(dirname(target), { recursive: true });
			writeFileSync(target, "example");
			symlinkSync(target, join(cwd, "alias"));
			linkSync(target, join(cwd, "another"));
			for (const path of [target, "alias", "another"]) {
				for (const tool of ["read", "ls", "find", "grep", "write", "edit"]) {
					expect((await check(tool, { path }))?.block, `${tool} ${path}`).toBe(true);
				}
			}
		},
	);
});

it("counts floating rejections only in hooks whose failures count", async () => {
	// Invoke the installed listener in the callback's async context, without leaking an actual rejection into Vitest.
	const host = await hostSession(
		[
			{
				name: "floating",
				code: `export default api => {
			const reject = async () => {
				await Promise.resolve();
				process.listeners("unhandledRejection").find(fn => fn.toString().includes("callbackOwner"))(new Error("floating"), Promise.resolve());
			};
			api.registerRpc("send", reject);
			api.registerCommand("sample", {run: reject});
			api.on("tool_call", reject);
			api.on("session_shutdown", reject);
			api.registerTool({name:"sample_tool",description:"test",parameters:{type:"object",properties:{}},execute:async () => {
				await reject(); return {content:[{type:"text",text:"ok"}]};
			}});
			return reject();
		}`,
			},
		],
		{ layers: { quarantineAfter: 1 } },
	);
	try {
		await dispatchLayerRpc({ layer: "floating", method: "send", params: null });
		await host.session.prompt("/sample");
		host.faux.setResponses([
			fauxAssistantMessage(fauxToolCall("sample_tool", {}), { stopReason: "toolUse" }),
			fauxAssistantMessage("done"),
		]);
		await host.session.prompt("run");
		expect.soft(host.records.filter((r) => r.code === "LAYER_QUARANTINED")).toHaveLength(0);
	} finally {
		await host.close();
	}
	expect(host.records.filter((r) => r.code === "LAYER_UNHANDLED_REJECTION").map((r) => r.where)).toEqual([
		"setup",
		"rpc:send",
		"command:sample",
		"hook:tool_call",
		"tool:sample_tool",
		"hook:session_shutdown",
	]);
	expect(host.records.filter((r) => r.code === "LAYER_QUARANTINED").map((r) => r.where)).toEqual([
		"hook:session_shutdown",
	]);
});
