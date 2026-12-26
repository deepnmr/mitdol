// Settings writes obey the same JSON and byte-size boundary as reads.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Type } from "typebox";
import { describe, expect, it } from "vitest";
import { createLayerSettings } from "../../src/layers/layer-settings.ts";

describe("round 6 settings serialization", () => {
	it.each(["oversized", "JSON changes schema"])("rejects %s before replacing a usable file", (kind) => {
		const dir = mkdtempSync(join(tmpdir(), "sec6c-settings-"));
		try {
			const settings = createLayerSettings(dir, "sample");
			settings.define(Type.Object({ text: Type.String() }), { text: "default" });
			settings.set({ text: "saved" });
			const before = readFileSync(settings.path(), "utf8");
			const patch =
				kind === "oversized" ? { text: "界".repeat(400_000) } : { text: "valid", toJSON: () => ({ text: 12 }) };
			expect(() => settings.set(patch)).toThrow(expect.objectContaining({ code: "LAYER_SETTINGS_INVALID" }));
			expect(readFileSync(settings.path(), "utf8")).toBe(before);
			expect(settings.get()).toEqual({ text: "saved" });
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
