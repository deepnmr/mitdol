// A present but unreadable settings path never becomes missing-file defaults.
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { loadEngineSettings } from "../../src/layers/engine-settings.ts";

it("closes permissions for dangling and cyclic settings links", () => {
	const dir = mkdtempSync(join(tmpdir(), "sec6-settings-"));
	const path = join(dir, "engine.json");
	try {
		for (const target of [join(dir, "missing.json"), path]) {
			symlinkSync(target, path);
			const settings = loadEngineSettings(dir);
			expect(settings.problem).toBeDefined();
			expect(settings.section("permissions")).toBeNull();
			rmSync(path);
		}
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
