import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Type } from "typebox";
import { describe, expect, it } from "vitest";
import { LayerError } from "../../src/layers/errors.ts";
import { createLayerSettings } from "../../src/layers/layer-settings.ts";

describe("invalid stored layer settings", () => {
	it.each(["{", "null", "[]", '{"deny":"wrong"}'])("rejects %s consistently without rewriting it", (text) => {
		const dir = mkdtempSync(join(tmpdir(), "sec3b-settings-"));
		try {
			const settings = createLayerSettings(dir, "alpha");
			settings.define(Type.Object({ deny: Type.Boolean() }), { deny: true });
			mkdirSync(dirname(settings.path()), { recursive: true });
			writeFileSync(settings.path(), text);
			for (const action of [() => settings.get(), () => settings.set({ deny: false })]) {
				expect(action).toThrow(LayerError);
				expect(action).toThrow(
					expect.objectContaining({
						code: "LAYER_SETTINGS_INVALID",
						message: expect.stringContaining(settings.path()),
					}),
				);
			}
			expect(readFileSync(settings.path(), "utf8")).toBe(text);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
