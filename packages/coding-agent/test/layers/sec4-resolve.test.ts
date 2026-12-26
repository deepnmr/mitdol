import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadEngineSettings } from "../../src/layers/engine-settings.ts";

describe("global layer trust settings", () => {
	it("rejects cwd-relative trusted paths before host resolution", () => {
		const dir = mkdtempSync(join(tmpdir(), "sec4-resolve-"));
		try {
			writeFileSync(
				join(dir, "engine.json"),
				JSON.stringify({ layers: { paths: ["./guard"], trusted: ["./guard"] } }),
			);
			const settings = loadEngineSettings(dir);
			expect(settings.layers.paths).toEqual([]);
			expect(settings.layers.trusted).toEqual([]);
			expect(settings.problem).toContain("not absolute");
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
	it("reads layer sources only from the selected agent settings, never repository settings", () => {
		const dir = mkdtempSync(join(tmpdir(), "sec4-global-settings-"));
		try {
			writeFileSync(
				join(dir, "engine.json"),
				JSON.stringify({ layers: { paths: [join(dir, "trusted")], trusted: [join(dir, "trusted")] } }),
			);
			const settings = loadEngineSettings(dir);
			expect(settings.path).toBe(join(dir, "engine.json"));
			expect(settings.layers.paths).toEqual([join(dir, "trusted")]);
			expect(settings.section("project")).toBeUndefined();
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
