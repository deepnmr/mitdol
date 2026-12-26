import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Type } from "typebox";
import { describe, expect, it } from "vitest";
import { createLayerSettings } from "../../src/layers/layer-settings.ts";

describe("atomic private layer settings", () => {
	it("ignores a planted predictable temporary symlink", () => {
		const dir = mkdtempSync(join(tmpdir(), "sec4-layer-settings-"));
		try {
			const settings = createLayerSettings(dir, "guard");
			settings.define(Type.Object({ value: Type.String() }), { value: "default" });
			const path = settings.path();
			mkdirSync(join(dir, "layer-data", "guard"), { recursive: true, mode: 0o700 });
			const target = join(dir, "victim");
			writeFileSync(target, "unchanged");
			symlinkSync(target, `${path}.${process.pid}.tmp`);
			settings.set({ value: "saved" });
			expect(readFileSync(target, "utf8")).toBe("unchanged");
			expect(settings.get()).toEqual({ value: "saved" });
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
