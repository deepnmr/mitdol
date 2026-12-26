import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadEngineSettings } from "../../src/layers/engine-settings.ts";

describe("security settings boundaries", () => {
	it.each([null, [], { required: "guard" }, { required: [3] }])(
		"closes permission gates for invalid layer requirements %j",
		(layers) => {
			const dir = mkdtempSync(join(tmpdir(), "sec4-settings-"));
			try {
				writeFileSync(join(dir, "engine.json"), JSON.stringify({ layers }));
				const settings = loadEngineSettings(dir);
				expect(settings.problem).toBeDefined();
				expect(settings.section("permissions")).toBeNull();
			} finally {
				rmSync(dir, { recursive: true, force: true });
			}
		},
	);
	it("clamps hook timeouts to the timer's representable range", () => {
		const dir = mkdtempSync(join(tmpdir(), "sec4-settings-"));
		try {
			writeFileSync(join(dir, "engine.json"), JSON.stringify({ layers: { hookTimeoutMs: 9999999999 } }));
			expect(loadEngineSettings(dir).layers.hookTimeoutMs).toBe(2147483647);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
