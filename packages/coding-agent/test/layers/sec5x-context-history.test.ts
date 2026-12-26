// Write validation never rewrites or drops older session entry types.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { ExtensionAPI, ExtensionContext } from "../../src/core/extensions/types.ts";
import { SessionManager } from "../../src/core/session-manager.ts";
import { createLayerContext } from "../../src/layers/context.ts";

describe("legacy entry reads", () => {
	it("opens and lists uppercase spaced and reserved stored types exactly", () => {
		const dir = mkdtempSync(join(tmpdir(), "sec5x-history-"));
		try {
			const file = join(dir, "session.jsonl");
			const types = ["UpperCase", "old type with spaces", "layer_job"];
			writeFileSync(
				file,
				`${[
					{ type: "session", version: 3, id: "legacy", timestamp: new Date().toISOString(), cwd: dir },
					...types.map((type, index) => ({
						type: "custom",
						id: `entry${index}`,
						parentId: index === 0 ? null : `entry${index - 1}`,
						timestamp: "2026-01-01T00:00:00.000Z",
						customType: `layer:alpha:${type}`,
						data: { type },
					})),
				]
					.map((entry) => JSON.stringify(entry))
					.join("\n")}\n`,
			);
			const manager = SessionManager.open(file, dir);
			const context = createLayerContext({ pi: {} as ExtensionAPI, guardSync: (_l, _w, fn) => fn() }, "alpha", {
				sessionManager: manager,
			} as unknown as ExtensionContext);
			expect(context.session.entries.list().map((entry) => entry.type)).toEqual(types);
			for (const type of types) expect(context.session.entries.list(type)).toMatchObject([{ type, data: { type } }]);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
