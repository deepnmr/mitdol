// Round-three permission regressions: aliases, malformed settings, and engine control files.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ExtensionContext, ToolCallEvent } from "../../src/core/extensions/types.ts";
import { loadEngineSettings } from "../../src/layers/engine-settings.ts";
import type { HostServices } from "../../src/layers/host-services.ts";
import { createPermissionGate } from "../../src/layers/permissions.ts";

const folders: string[] = [];
afterEach(() => {
	for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function fixture(raw: unknown) {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), "sec3-permissions-")));
	folders.push(dir);
	const agentDir = join(dir, "agent");
	mkdirSync(agentDir);
	writeFileSync(join(agentDir, "engine.json"), JSON.stringify({ permissions: raw }));
	let start: ((context: ExtensionContext) => Promise<void> | void) | undefined;
	const output = vi.fn();
	const instance = createPermissionGate({
		agentDir,
		settings: loadEngineSettings(agentDir),
		onSessionStart: (listener: (context: ExtensionContext) => Promise<void> | void) => {
			start = listener;
		},
		emitOutput: output,
	} as unknown as HostServices);
	const context = { cwd: dir, hasUI: false } as ExtensionContext;
	return {
		dir,
		agentDir,
		output,
		start: () => start?.(context),
		check: (toolName: string, input: Record<string, unknown>) =>
			instance.check(
				{
					type: "tool_call",
					toolCallId: "sec3",
					toolName,
					input,
				} as ToolCallEvent,
				context,
			),
	};
}

describe("round-three permissions", () => {
	it.each(["grep", "find", "ls"])("010-1 read path rules protect %s", async (tool) => {
		const f = fixture({ rules: [{ tool: "read", match: "*/secret/*", action: "deny" }] });
		// A folder above passes: what the rule means is left out of the results (sec5-search-filter, search-wildcard-rules).
		expect(await f.check(tool, { path: f.dir })).toBeUndefined();
		expect((await f.check(tool, { path: join(f.dir, "secret") }))?.block).toBe(true);
		expect((await f.check(tool, { path: join(f.dir, "secret", "key") }))?.block).toBe(true);
		expect(await f.check("write", { path: join(f.dir, "secret", "key") })).toBeUndefined();
	});
	it.each([
		"/bin/rm x",
		"r\\m x",
		'"rm" x',
		"'rm' x",
		"X=1 rm x",
		"command rm x",
		"exec rm x",
		"nohup rm x",
		"time rm x",
		"sudo rm x",
	])("010-2 normalizes %s", async (command) => {
		// exec is uncertain, so only a restriction matching the whole text can deny it.
		const f = fixture({
			rules: [{ tool: "bash", match: command === "exec rm x" ? "exec rm *" : "rm *", action: "deny" }],
		});
		expect((await f.check("bash", { command }))?.block).toBe(true);
	});
	it.each(["read", "edit", "write"])("010-3 checks both last-component symlink spellings for %s", async (tool) => {
		const f = fixture({ rules: [{ tool, match: "*/alias", action: "deny" }] });
		writeFileSync(join(f.dir, "target"), "text");
		symlinkSync(join(f.dir, "target"), join(f.dir, "alias"));
		expect((await f.check(tool, { path: "alias" }))?.block).toBe(true);
	});
	it("010-4 denies every tool and reports invalid settings at session start", async () => {
		const f = fixture({ default: "typo" });
		await f.start();
		expect(f.output).toHaveBeenCalled();
		for (const tool of ["read", "grep", "find", "ls", "write", "bash"]) {
			const reason = (await f.check(tool, { path: ".", command: "echo x" }))?.reason ?? "";
			// The user is told which file, what is wrong, and how to get going again.
			expect(reason).toContain("the settings file");
			expect(reason).toContain("cannot be used");
			expect(reason).toContain("permissions.default");
			expect(reason).toContain("start a new session");
		}
	});
	it("010-5 downgrades surviving explicit allow rules after a dropped rule", async () => {
		const f = fixture({
			rules: [
				{ tool: "bash", action: "allow" },
				{ tool: "bash", match: "rm *", action: "dney" },
			],
		});
		expect((await f.check("bash", { command: "rm x" }))?.reason).toContain("(ask)");
	});
	it.each(["write", "edit"])("010-6 protects control files from %s regardless of allow rules", async (tool) => {
		const f = fixture({ rules: [{ tool: "*", action: "allow" }] });
		for (const path of [
			"engine.json",
			"auth.json",
			"mcp-auth.json",
			"layers/x/index.ts",
			"layer-data/x/settings.json",
			"opened-tokens/x.token",
		]) {
			expect((await f.check(tool, { path: join(f.agentDir, path) }))?.block, path).toBe(true);
		}
	});
	it.each(["read", "grep", "find", "ls"])("010-6 protects credentials from %s and search ancestors", async (tool) => {
		const f = fixture({});
		for (const name of ["auth.json", "mcp-auth.json"]) {
			expect((await f.check(tool, { path: join(f.agentDir, name) }))?.block).toBe(true);
		}
		// A folder above the credential files is not refused: the content search leaves the files out of its
		// result (sec3-grep-exclusion.test.ts), and listings filter the names too.
		if (tool !== "read") expect((await f.check(tool, { path: f.dir }))?.block).not.toBe(true);
	});
});
