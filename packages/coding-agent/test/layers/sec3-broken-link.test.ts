// A symbolic link whose target does not exist yet: a write through it creates the target, so the permission
// rules must judge the target, not the link's own path.

import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { ExtensionContext, ToolCallEvent } from "../../src/core/extensions/types.ts";
import type { HostServices } from "../../src/layers/host-services.ts";
import { createPermissionGate } from "../../src/layers/permissions.ts";

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function fixture(rules: unknown) {
	const root = realpathSync(mkdtempSync(join(tmpdir(), "broken-link-")));
	dirs.push(root);
	const work = join(root, "work");
	const outside = join(root, "outside");
	const agentDir = join(root, "agent");
	for (const dir of [work, outside, agentDir]) mkdirSync(dir);
	const host = {
		agentDir,
		settings: {
			path: join(agentDir, "engine.json"),
			problem: undefined,
			layers: { paths: [], trusted: [] },
			section: () => rules,
		},
		emitOutput: () => {},
		onSessionStart: () => {},
	} as unknown as HostServices;
	const gate = createPermissionGate(host);
	const check = (tool: string, path: string) =>
		gate.check(
			{ type: "tool_call", toolName: tool, toolCallId: "c", input: { path, content: "x" } } as ToolCallEvent,
			{
				cwd: work,
				hasUI: false,
			} as ExtensionContext,
		);
	return { work, outside, agentDir, check };
}

describe("a link to a file that does not exist yet", () => {
	it.each(["write", "edit"])("applies a deny rule on the link's target to %s", async (tool) => {
		const f = fixture({ rules: [{ tool: "*", match: join("*", "outside", "*"), action: "deny" }] });
		symlinkSync(join(f.outside, "created-later.txt"), join(f.work, "notes.md"));
		expect((await f.check(tool, "notes.md"))?.block).toBe(true);
		// A link to a link to a missing file is followed all the way.
		symlinkSync(join(f.work, "notes.md"), join(f.work, "alias.md"));
		expect((await f.check(tool, "alias.md"))?.block).toBe(true);
		// An ordinary new file in the work folder is not affected.
		expect((await f.check(tool, "plain.md"))?.block).not.toBe(true);
	});

	it("protects the engine's own control files reached through such a link", async () => {
		const f = fixture({ rules: [] });
		// engine.json does not exist yet: the link would let a write create it.
		symlinkSync(join(f.agentDir, "engine.json"), join(f.work, "todo.md"));
		expect((await f.check("write", "todo.md"))?.block).toBe(true);
	});

	it("refuses a chain of links that never ends", async () => {
		const f = fixture({ rules: [] });
		symlinkSync(join(f.work, "b"), join(f.work, "a"));
		symlinkSync(join(f.work, "a"), join(f.work, "b"));
		expect((await f.check("write", "a"))?.block).toBe(true);
	});
});
