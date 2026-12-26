// Invalid engine settings retain usable defaults and preserve feature sections.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadEngineSettings } from "../../src/layers/engine-settings.ts";

let dir: string;
beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "settings-more-"));
});
afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
});

describe("engine setting defaults", () => {
	it("reports malformed JSON while retaining defaults", () => {
		writeFileSync(join(dir, "engine.json"), "{");
		const settings = loadEngineSettings(dir);
		expect(settings.problem).toBe("the file is not valid JSON at line 1, column 2");
		expect(settings.layers).toEqual({
			paths: [],
			trusted: [],
			required: [],
			hookTimeoutMs: 60000,
			quarantineAfter: 5,
		});
	});
	it.each([null, [], "invalid", 1])("closes permissions for a non-object layer section %j", (layers) => {
		writeFileSync(join(dir, "engine.json"), JSON.stringify({ layers, permissions: { default: "deny" } }));
		const settings = loadEngineSettings(dir);
		expect(settings.layers.hookTimeoutMs).toBe(60000);
		expect(settings.section("permissions")).toBeNull();
		expect(settings.section("missing")).toBeUndefined();
	});
	it.each([-1, 0.5, "100", null])("rejects an invalid integer limit %j", (value) => {
		writeFileSync(
			join(dir, "engine.json"),
			JSON.stringify({ layers: { hookTimeoutMs: value, quarantineAfter: value } }),
		);
		expect(loadEngineSettings(dir).layers).toMatchObject({ hookTimeoutMs: 60000, quarantineAfter: 5 });
	});
	it("allows zero hook timeout and clamps zero quarantine to one", () => {
		writeFileSync(join(dir, "engine.json"), JSON.stringify({ layers: { hookTimeoutMs: 0, quarantineAfter: 0 } }));
		expect(loadEngineSettings(dir).layers).toMatchObject({ hookTimeoutMs: 0, quarantineAfter: 1 });
	});
});
