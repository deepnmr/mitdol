import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadEngineSettings } from "../../src/layers/engine-settings.ts";
import { layerDataDir } from "../../src/layers/layer-settings.ts";
import { parsePermissionRules } from "../../src/layers/permissions.ts";

const folders: string[] = [];
afterEach(() => {
	for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

describe("settings security boundaries", () => {
	it("rejects Windows paths with no fixed drive", () => {
		const dir = mkdtempSync(join(tmpdir(), "sec2-settings-"));
		folders.push(dir);
		writeFileSync(
			join(dir, "engine.json"),
			JSON.stringify({ layers: { paths: ["\\tools\\layer", "C:tools"], trusted: ["\\tools\\layer"] } }),
		);
		const settings = loadEngineSettings(dir);
		expect(settings.layers.paths).toEqual([]);
		expect(settings.layers.trusted).toEqual([]);
	});
	it("keeps unreadable permissions malformed", () => {
		const dir = mkdtempSync(join(tmpdir(), "sec2-settings-"));
		folders.push(dir);
		writeFileSync(join(dir, "engine.json"), "{oops");
		const settings = loadEngineSettings(dir);
		expect(settings.problem).toBeDefined();
		expect(parsePermissionRules(settings.section("permissions")).problems.length).toBeGreaterThan(0);
	});
	it.each(["../escape", ".", "..", "a:b", "engine"])("refuses unsafe data directory %s", (name) => {
		expect(() => layerDataDir(tmpdir(), name)).toThrow();
	});
});
