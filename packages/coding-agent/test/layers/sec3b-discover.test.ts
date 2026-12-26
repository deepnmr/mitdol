import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { discoverLayers } from "../../src/layers/discover.ts";

describe("broken entry links", () => {
	it("refuses a link even before its outside target exists", () => {
		const dir = mkdtempSync(join(tmpdir(), "sec3b-discover-"));
		try {
			const layer = join(dir, "layer");
			mkdirSync(layer);
			writeFileSync(
				join(layer, "layer.json"),
				JSON.stringify({ name: "alpha", version: "1.0.0", level: 1, engine: "*" }),
			);
			symlinkSync(join(dir, "missing.ts"), join(layer, "index.ts"));
			const scan = discoverLayers({ agentDir: dir, settingsPaths: [layer], flagPaths: [], cwd: dir }, 2);
			expect(scan.candidates).toEqual([]);
			expect(scan.unreadable[0]?.message).toContain("broken symbolic link");
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
