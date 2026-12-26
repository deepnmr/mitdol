// An absent entry cannot become a trusted discovery candidate.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { discoverLayers } from "../../src/layers/discover.ts";

describe("missing layer entry", () => {
	it("refuses a missing entry file", () => {
		const dir = mkdtempSync(join(tmpdir(), "sec5x-discover-"));
		try {
			const layer = join(dir, "layer");
			mkdirSync(layer);
			writeFileSync(
				join(layer, "layer.json"),
				JSON.stringify({ name: "guard", version: "1.0.0", level: 1, engine: "^1", main: "missing.js" }),
			);
			const result = discoverLayers({ agentDir: dir, settingsPaths: [layer], flagPaths: [], cwd: dir }, 2);
			expect(result.candidates).toEqual([]);
			expect(result.unreadable).toHaveLength(1);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
