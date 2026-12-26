import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { ExtensionContext, ToolCallEvent } from "../../src/core/extensions/types.ts";
import { loadEngineSettings } from "../../src/layers/engine-settings.ts";
import type { HostServices } from "../../src/layers/host-services.ts";
import { createPermissionGate } from "../../src/layers/permissions.ts";

describe("round-four permission boundaries", () => {
	it("protects every configured, trusted and mounted layer folder", async () => {
		const dir = realpathSync(mkdtempSync(join(tmpdir(), "sec4-permissions-")));
		try {
			const paths = ["configured", "trusted", "mounted"].map((name) => join(dir, name));
			for (const path of paths) mkdirSync(path);
			writeFileSync(
				join(dir, "engine.json"),
				JSON.stringify({ layers: { paths: [paths[0]], trusted: [paths[1]] } }),
			);
			const gate = createPermissionGate({
				agentDir: dir,
				settings: loadEngineSettings(dir),
				protectedLayerPaths: () => [paths[2]],
				onSessionStart: () => {},
			} as unknown as HostServices);
			for (const path of paths)
				for (const toolName of ["write", "edit"])
					expect(
						(
							await gate.check(
								{
									type: "tool_call",
									toolCallId: "x",
									toolName,
									input: { path: join(path, "index.ts") },
								} as ToolCallEvent,
								{ cwd: dir } as ExtensionContext,
							)
						)?.block,
					).toBe(true);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
	it.each([
		"echo ok > x",
		"echo $'\\'' ; rm x #'",
		'sudo bash "-c" "rm x"',
		"pwsh -EncodedCommand abc",
		"if true; then rm x; fi",
		"timeout 9 rm x",
		"nice rm x",
	])("rejects indirect shell execution under a patterned allowance: %s", async (command) => {
		const dir = mkdtempSync(join(tmpdir(), "sec4-shell-"));
		try {
			writeFileSync(
				join(dir, "engine.json"),
				JSON.stringify({
					permissions: { default: "deny", rules: [{ tool: "bash", match: "?*", action: "allow" }] },
				}),
			);
			const gate = createPermissionGate({
				agentDir: dir,
				settings: loadEngineSettings(dir),
				onSessionStart: () => {},
			} as unknown as HostServices);
			expect(
				(
					await gate.check(
						{ type: "tool_call", toolCallId: "x", toolName: "bash", input: { command } } as ToolCallEvent,
						{ cwd: dir } as ExtensionContext,
					)
				)?.block,
			).toBe(true);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
	it("resolves dot-dot after following a symlink in a dangling link target", async () => {
		const dir = realpathSync(mkdtempSync(join(tmpdir(), "sec4-link-")));
		try {
			mkdirSync(join(dir, "project"));
			mkdirSync(join(dir, "outside"));
			mkdirSync(join(dir, "outside", "nested"));
			symlinkSync(join(dir, "outside", "nested"), join(dir, "project", "s"));
			symlinkSync("s/../new", join(dir, "project", "l"));
			writeFileSync(
				join(dir, "engine.json"),
				JSON.stringify({
					permissions: { rules: [{ tool: "write", match: join(dir, "outside", "*"), action: "deny" }] },
				}),
			);
			const gate = createPermissionGate({
				agentDir: join(dir, "agent"),
				settings: loadEngineSettings(dir),
				onSessionStart: () => {},
			} as unknown as HostServices);
			expect(
				(
					await gate.check(
						{ type: "tool_call", toolCallId: "x", toolName: "write", input: { path: "l" } } as ToolCallEvent,
						{ cwd: join(dir, "project") } as ExtensionContext,
					)
				)?.block,
			).toBe(true);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
