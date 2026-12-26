// Approval decisions for reviewed engine files, ordinary long changes, and shell redirections.
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	rmSync,
	statSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import { CONFIG_DIR_NAME } from "../../src/config.ts";
import type { ExtensionContext } from "../../src/core/extensions/types.ts";
import { type Settings, SettingsSchema } from "../../src/core/settings-schema.ts";
import { loadEngineSettings } from "../../src/layers/engine-settings.ts";
import type { HostServices } from "../../src/layers/host-services.ts";
import { CODE_LEADING_SETTINGS, createPermissionGate } from "../../src/layers/permissions.ts";

const folders: string[] = [];
afterEach(() => {
	for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});
function fixture() {
	const cwd = realpathSync(mkdtempSync(join(tmpdir(), "approvals-")));
	folders.push(cwd);
	const agentDir = join(cwd, "agent");
	const project = join(cwd, CONFIG_DIR_NAME);
	for (const path of [agentDir, project]) mkdirSync(path);
	const confirm = vi.fn(async (_title: string, _message: string) => true);
	function gate(permissions: unknown = {}) {
		writeFileSync(join(agentDir, "engine.json"), JSON.stringify({ permissions }));
		const instance = createPermissionGate({ agentDir, settings: loadEngineSettings(agentDir) } as HostServices);
		return (toolName: string, input: Record<string, unknown>, mode: ExtensionContext["mode"] = "tui") =>
			instance.check({ type: "tool_call", toolName, toolCallId: "review", input }, {
				cwd,
				mode,
				hasUI: mode === "tui" || mode === "rpc",
				ui: { confirm },
			} as unknown as ExtensionContext);
	}
	return { cwd, agentDir, project, gate, confirm };
}

describe("mandatory review", () => {
	it.each([
		["addition", undefined, { command: "fixture" }],
		["command", { command: "first" }, { command: "second" }],
		["args", { command: "fixture" }, { command: "fixture", args: ["changed"] }],
		["env", { command: "fixture" }, { command: "fixture", env: { TOKEN: "private-value" } }],
		["url", { url: "https://a.invalid" }, { url: "https://b.invalid" }],
		["removal", { command: "fixture" }, undefined],
	] as const)("summarizes an MCP server %s without values", async (_, before, after) => {
		const { agentDir, confirm, gate } = fixture();
		const path = join(agentDir, "mcp.json");
		const config = (entry: unknown) =>
			JSON.stringify({ mcpServers: { stable: { command: "fixed" }, "sample\u200b\n": entry } });
		writeFileSync(path, config(before));
		await gate()("write", { path, content: config(after) });
		const summary = confirm.mock.calls[0][1].split("\n").find((line) => line.startsWith("Code-loading settings:"));
		expect(summary).toBe('Code-loading settings: mcpServers: "sample\\u{200b}\\u{a}"');
	});
	it("compares MCP edits through aliases and distinguishes formatting and invalid data", async () => {
		const { project, confirm, gate, cwd } = fixture();
		const path = join(cwd, "server-settings-link");
		const target = join(project, "mcp.json");
		writeFileSync(target, '{"autoEnableCodemode":false}');
		symlinkSync(target, path);
		const check = gate();
		await check("write", { path, content: '{ "autoEnableCodemode": false }' });
		expect(confirm.mock.calls[0][1]).toContain("Code-loading settings: none changed");
		await check("edit", { path, edits: [{ oldText: "false", newText: "true" }] });
		expect(confirm.mock.calls[1][1]).toContain("Code-loading settings: autoEnableCodemode");
		await check("write", { path, content: '{"mcpServers":null}' });
		expect(confirm.mock.calls[2][1]).toContain("Cannot compare settings");
	});

	for (const scope of ["user", "project", "nested"] as const) {
		for (const spelling of ["direct", "alias", "mixed"]) {
			it.each(["write", "edit"])(`reviews %s of ${scope} MCP settings (${spelling})`, async (tool) => {
				const { gate, confirm, agentDir, cwd, project } = fixture();
				const roots = { user: agentDir, project, nested: join(cwd, "child", CONFIG_DIR_NAME) };
				const root = roots[scope];
				mkdirSync(root, { recursive: true });
				const file = join(root, spelling === "mixed" ? "McP.JsOn" : "mcp.json");
				writeFileSync(file, "{}");
				const path = spelling === "alias" ? join(cwd, "config-link") : file;
				if (path !== file) symlinkSync(file, path);
				const input =
					tool === "write" ? { path, content: "{ }" } : { path, edits: [{ oldText: "{}", newText: "{ }" }] };
				const check = gate();
				confirm.mockResolvedValueOnce(false);
				const declined = await check(tool, input);
				expect(confirm).toHaveBeenCalledTimes(1);
				expect(declined?.block).toBe(true);
				expect((await check(tool, input, "print"))?.reason).toContain("no screen");
				expect(await check(tool, input)).toBeUndefined();
				expect(confirm).toHaveBeenCalledTimes(2);
			});
		}
	}

	it("classifies every settings key, including legacy input", () => {
		const plain = [
			"$schema",
			"lastChangelogVersion",
			"radiusIntroShown",
			"extensionChangelogVersions",
			"defaultProvider",
			"defaultModel",
			"defaultThinkingLevel",
			"modelThinkingLevels",
			"transport",
			"sessionShareDestination",
			"steeringMode",
			"followUpMode",
			"compaction",
			"branchSummary",
			"retry",
			"hideThinkingBlock",
			"quietStartup",
			"collapseChangelog",
			"enableAnalytics",
			"trackingId",
			"deviceId",
			"terminal",
			"images",
			"enabledModels",
			"doubleEscapeAction",
			"treeFilterMode",
			"thinkingBudgets",
			"editorPaddingX",
			"outputPad",
			"autocompleteMaxVisible",
			"showHardwareCursor",
			"markdown",
			"warnings",
			"notices",
			"sessionDir",
			"httpProxy",
			"httpIdleTimeoutMs",
			"cacheWarming",
			"websocketConnectTimeoutMs",
			"tuiMode",
			"fullscreenExitOutput",
			"fullscreenScrollbar",
			"fullscreenCopyOnSelect",
			"fullscreenWheelScrollLines",
			"queueMode",
			"websockets",
			"showCacheMissNotices",
		] as const;
		expectTypeOf<
			Exclude<keyof Settings, (typeof plain)[number] | (typeof CODE_LEADING_SETTINGS)[number]>
		>().toEqualTypeOf<never>();
		expect([...CODE_LEADING_SETTINGS, ...plain].sort()).toEqual(Object.keys(SettingsSchema.properties).sort());
	});
	it("asks for instructions and settings but never offers an override for code or credentials", async () => {
		const { agentDir, project, gate, confirm } = fixture();
		const check = gate({ rules: [{ tool: "*", match: "*", action: "allow" }] });
		for (const base of [agentDir, project]) {
			for (const name of [
				"AGENTS.md",
				"Agents.OVERRIDE.md",
				"CLAUDE.MD",
				"SYSTEM.md",
				"APPEND_SYSTEM.md",
				"settings.json",
			]) {
				const path = join(base, name);
				expect(await check("write", { path, content: "{}" }), name).toBeUndefined();
				expect(confirm).toHaveBeenCalledWith("Allow write?", expect.stringContaining(path));
				confirm.mockClear();
				expect((await check("write", { path, content: "{}" }, "print"))?.reason).toContain("no screen");
			}
		}
		for (const name of [
			"extensions/file",
			"bin/rg",
			"git/f",
			"npm/f",
			"tmp/extensions/f",
			"layers/f",
			"layer-data/f",
			"auth.json",
			"mcp-auth.json",
			"opened-tokens/f",
			"models.json",
			"engine.json",
			"ledger/f",
			"wake/f",
			"opened/f",
		]) {
			expect((await check("write", { path: join(agentDir, name), content: "ok" }))?.block, name).toBe(true);
		}
		expect(confirm).not.toHaveBeenCalled();
	});
	it("permits only an exact instruction allow without a screen and never a linked settings file", async () => {
		const { agentDir, project, gate } = fixture();
		const instruction = join(agentDir, "AGENTS.md");
		const settings = join(project, "settings.json");
		const check = gate({
			rules: [instruction, settings].map((match) => ({ tool: "write", match, action: "allow" })),
		});
		expect(await check("write", { path: instruction, content: "ok" }, "print")).toBeUndefined();
		expect((await check("write", { path: settings, content: "{}" }, "print"))?.block).toBe(true);
		symlinkSync(settings, instruction);
		expect((await check("write", { path: instruction, content: "{}" }, "print"))?.block).toBe(true);
	});
	it("refuses a closed RPC stream immediately, without issuing a request", async () => {
		const { agentDir, gate, confirm } = fixture();
		const ended = vi.spyOn(process.stdin, "readableEnded", "get").mockReturnValue(true);
		try {
			const result = await gate()("write", { path: join(agentDir, "settings.json"), content: "{}" }, "rpc");
			expect(result?.reason).toContain("no screen");
			expect(confirm).not.toHaveBeenCalled();
		} finally {
			ended.mockRestore();
		}
	});
	it("names added, removed and edited code keys, excluding unchanged keys", async () => {
		const { agentDir, gate, confirm } = fixture();
		const path = join(agentDir, "settings.json");
		writeFileSync(path, '{"shellPath":"a","extensions":["same"],"packages":["old"]}');
		const check = gate();
		await check("write", { path, content: '{"extensions":["same"],"npmCommand":["npm"]}' });
		const keys = confirm.mock.calls[0][1].split("\n").find((line) => line.startsWith("Code-loading settings:"));
		for (const key of ["shellPath", "packages", "npmCommand"]) expect(keys).toContain(key);
		expect(keys).not.toContain("extensions");
		await check("edit", {
			path,
			edits: [
				{ oldText: '"a"', newText: '"b"' },
				{ oldText: '"old"', newText: '"new"' },
			],
		});
		const changed = confirm.mock.calls[1][1];
		expect(changed).toMatch(/Code-loading settings: .*shellPath/u);
		expect(changed).toMatch(/Code-loading settings: .*packages/u);
		expect(changed).toContain('"old"');
		expect(changed).toContain('"new"');
		expect(changed).toContain("Edit fragments: 4 lines, 16 bytes");
	});
});

describe("approval display and shell matching", () => {
	it.each(["ask", "deny"])("allows only safe redirects under default %s", async (action) => {
		const { gate } = fixture();
		const check = gate({
			default: action,
			rules: ["git status*", "head*"].map((match) => ({ tool: "bash", match, action: "allow" })),
		});
		for (const command of [
			"git status 2>&1 | head",
			"git status >/dev/null && head",
			"git status 2>/dev/null || head",
			"git status &>/dev/null; head",
			"git status </dev/null",
		]) {
			expect(await check("bash", { command }, "print"), command).toBeUndefined();
		}
		for (const command of [
			"git status > out.txt",
			"git status >/dev/null-other",
			"git status 2>&1 | other",
			"git status >(cat)",
		]) {
			expect((await check("bash", { command }, "print"))?.block, command).toBe(true);
		}
	});
	it("strips safe redirections for exact matching while preserving the original deny check", async () => {
		const { gate } = fixture();
		const check = gate({
			default: "deny",
			rules: [
				{ tool: "bash", match: "git status", action: "allow" },
				{ tool: "bash", match: "*2>&1*", action: "deny" },
			],
		});
		expect(await check("bash", { command: "git status >/dev/null" })).toBeUndefined();
		expect((await check("bash", { command: "git status 2>&1" }))?.block).toBe(true);
	});
	it.each([81, 5000])(
		"reviews all %i lines through a private temporary file and deletes it on denial",
		async (count) => {
			const { gate, confirm } = fixture();
			const content = Array.from({ length: count }, (_, index) => `line ${index}`).join("\n");
			let file = "";
			confirm.mockImplementationOnce(async (_title, message) => {
				expect(message).toContain(`${count} lines`);
				expect(message).toContain(`${Buffer.byteLength(content)} bytes`);
				expect(message).toMatch(/middle \d+ lines left out/u);
				expect(message).toContain("line 0");
				expect(message).toContain(`line ${count - 1}`);
				file = message.match(/^Full text: (.+)$/mu)?.[1] ?? "";
				expect(statSync(file).mode & 0o777).toBe(0o600);
				expect(readFileSync(file, "utf8")).toBe(content);
				return false;
			});
			expect((await gate({ default: "ask" })("write", { path: "long.txt", content }))?.block).toBe(true);
			expect(file).not.toBe("");
			expect(existsSync(file)).toBe(false);
		},
	);
	it("shows invisible text and counts without rejecting file changes", async () => {
		const { gate, confirm } = fixture();
		const check = gate({ default: "ask" });
		expect(await check("write", { path: "example", content: "\ufeffa\u200b\u200be\u0301" })).toBeUndefined();
		const message = confirm.mock.calls[0][1];
		expect(message).toContain("\\u{feff}");
		expect(message).toContain("\\u{200b}");
		expect(message).toContain("Invisible/control characters: 3");
		for (const command of ["echo \u200b", "x\n".repeat(81), "x".repeat(8001)]) {
			expect((await check("bash", { command }))?.reason).toContain("save the script to a file and run it");
		}
		expect((await check("custom", { value: "x".repeat(8001) }))?.block).toBe(true);
		expect(confirm).toHaveBeenCalledTimes(1);
	});
});
