// Broken engine settings must close every tool gate and announce the problem at session start.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { ExtensionContext, ToolCallEvent } from "../../src/core/extensions/types.ts";
import { loadEngineSettings } from "../../src/layers/engine-settings.ts";
import { createPermissionGate } from "../../src/layers/permissions.ts";
import { fixture } from "./support/sec3c-host.ts";

describe("round 5 broken engine settings", () => {
	it.each(["unreadable", "json", "layers", "required", "required-item"])(
		"refuses all tools and announces %s settings",
		async (kind) => {
			const test = fixture();
			try {
				const path = join(test.dir, "engine.json");
				if (kind === "unreadable") mkdirSync(path);
				else
					writeFileSync(
						path,
						kind === "json"
							? "{"
							: JSON.stringify({
									layers: kind === "layers" ? [] : { required: kind === "required" ? "guard" : [3] },
								}),
					);
				test.host.settings = loadEngineSettings(test.dir);
				const starts: (() => unknown)[] = [];
				test.host.onSessionStart = (listener) => {
					starts.push(() => listener({} as ExtensionContext));
				};
				test.host.emitOutput = vi.fn();
				const gate = createPermissionGate(test.host);
				for (const start of starts) await start();
				expect(test.host.emitOutput).toHaveBeenCalledWith(
					expect.objectContaining({ type: "permission_settings_problem" }),
				);
				for (const toolName of ["read", "grep", "find", "ls", "bash", "write", "edit", "layer_tool"]) {
					const result = await gate.check(
						{ toolName, input: {}, toolCallId: toolName } as ToolCallEvent,
						{ cwd: test.dir } as ExtensionContext,
					);
					expect(result?.block, toolName).toBe(true);
					expect(result?.reason).toContain("Every tool is refused");
				}
			} finally {
				test.cleanup();
			}
		},
	);
});
