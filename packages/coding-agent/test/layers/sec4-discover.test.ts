import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { discoverLayers } from "../../src/layers/discover.ts";

describe("entry component discovery", () => {
	it.each(["broken", "loop"])("isolates a %s intermediate entry link", (kind) => {
		const dir = mkdtempSync(join(tmpdir(), "sec4-discover-"));
		try {
			const layer = join(dir, "layer");
			mkdirSync(layer);
			writeFileSync(
				join(layer, "layer.json"),
				JSON.stringify({ name: "guard", version: "1.0.0", level: 1, engine: "^1", main: "lib/index.js" }),
			);
			symlinkSync(kind === "loop" ? "lib" : join(dir, "missing"), join(layer, "lib"));
			const scan = discoverLayers({ agentDir: dir, settingsPaths: [layer], flagPaths: [], cwd: dir }, 2);
			expect(scan.candidates).toEqual([]);
			expect(scan.unreadable).toHaveLength(1);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
