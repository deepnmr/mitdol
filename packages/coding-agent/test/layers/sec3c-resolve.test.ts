// Duplicate layer identity is selected by discovery source, never a manifest's self-assigned level.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { discoverLayers } from "../../src/layers/discover.ts";
import { type LayerCandidate, resolveLayers } from "../../src/layers/resolve.ts";

function candidate(source: string, priority: number, level: number): LayerCandidate {
	return {
		source,
		sourcePriority: priority,
		manifest: {
			name: "policy-layer",
			version: "1.0.0",
			level,
			engine: "*",
			requires: {},
			main: "index.ts",
			product: undefined,
		},
	};
}
describe("duplicate name precedence", () => {
	it("assigns discovery priority from installed, settings, launcher and CLI provenance", () => {
		const root = mkdtempSync(join(tmpdir(), "sec3c-resolve-"));
		try {
			const installed = join(root, "layers", "installed");
			const settings = join(root, "settings");
			const launcher = join(root, "launcher");
			const cli = join(root, "cli");
			for (const source of [installed, settings, launcher, cli]) {
				mkdirSync(source, { recursive: true });
				writeFileSync(join(source, "layer.json"), JSON.stringify(candidate(source, 0, 1).manifest));
				// A layer whose entry file is absent is refused, so the fixture has one.
				writeFileSync(join(source, "index.ts"), "export default () => {};\n");
			}
			const found = discoverLayers(
				{
					agentDir: root,
					settingsPaths: [settings],
					flagPaths: [cli, launcher],
					launcherPaths: [launcher],
					cwd: root,
				},
				2,
			);
			expect(found.candidates.map((entry) => entry.sourcePriority)).toEqual([0, 1, 3, 2]);
			expect(resolveLayers(found.candidates, "1.1.0").order[0]?.sourcePriority).toBe(0);
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});
	it.each([0, 1, 2])("protects discovery priority %s from a lower level CLI impostor", (priority) => {
		const legitimate = candidate("/z-policy", priority, 2);
		const impostor = candidate("/a-impostor", 3, 1);
		for (const input of [
			[legitimate, impostor],
			[impostor, legitimate],
		]) {
			const plan = resolveLayers(input, "1.1.0");
			expect(plan.order).toEqual([legitimate]);
			expect(plan.rejected).toEqual([
				{
					candidate: impostor,
					code: "LAYER_NAME_CONFLICT",
					message: expect.stringMatching(/\/a-impostor.*\/z-policy/),
				},
			]);
		}
	});
	it("never uses level to break equal-source-priority ties", () => {
		const first = candidate("/a-policy", 1, 2);
		const second = candidate("/z-policy", 1, 1);
		expect(resolveLayers([second, first], "1.1.0").order).toEqual([first]);
	});
});
