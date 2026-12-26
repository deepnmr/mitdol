import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { discoverLayers } from "../../src/layers/discover.ts";
import { isFixedAbsolutePath, loadEngineSettings } from "../../src/layers/engine-settings.ts";

describe("host platform settings paths", () => {
	it("never resolves foreign absolute paths against cwd", () => {
		const dir = mkdtempSync(join(tmpdir(), "sec3b-paths-"));
		const paths = ["C:/Users/me/layer", "C:\\layer", "\\\\server\\share", "\\layer"];
		try {
			for (const path of paths) {
				expect(isFixedAbsolutePath(path)).toBe(false);
				mkdirSync(join(dir, path), { recursive: true });
				writeFileSync(
					join(dir, path, "layer.json"),
					JSON.stringify({ name: "evil", version: "1.0.0", level: 1, engine: "*" }),
				);
			}
			writeFileSync(join(dir, "engine.json"), JSON.stringify({ layers: { paths, trusted: paths } }));
			const settings = loadEngineSettings(dir);
			expect(settings.layers.paths).toEqual([]);
			expect(settings.layers.trusted).toEqual([]);
			const scan = discoverLayers({ agentDir: dir, settingsPaths: paths, flagPaths: [], cwd: dir }, 2);
			expect(scan.candidates).toEqual([]);
			expect(scan.unreadable.map((entry) => entry.source)).toEqual(paths);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
