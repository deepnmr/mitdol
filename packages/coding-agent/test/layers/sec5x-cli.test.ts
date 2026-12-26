// Stored trust identifies the real path that was granted, never a later link target.
import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { planLayers } from "../../src/layers/cli.ts";

describe("stored trust identity", () => {
	it("refuses a trusted path replaced by a link", () => {
		const dir = mkdtempSync(join(tmpdir(), "sec5x-cli-"));
		try {
			const layer = join(realpathSync(dir), "layer");
			const other = join(realpathSync(dir), "other");
			mkdirSync(layer);
			mkdirSync(other);
			writeFileSync(
				join(other, "layer.json"),
				JSON.stringify({ name: "guard", version: "1.0.0", level: 1, engine: "^1" }),
			);
			writeFileSync(join(other, "index.ts"), "export default () => {};");
			writeFileSync(join(dir, "engine.json"), JSON.stringify({ layers: { paths: [layer], trusted: [layer] } }));
			renameSync(layer, join(dir, "old"));
			symlinkSync(other, layer);
			expect(planLayers(dir, [], false, dir).layers[0]).toMatchObject({ state: "refused", code: "LAYER_UNTRUSTED" });
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
