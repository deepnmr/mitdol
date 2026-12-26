import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { writeLauncher } from "../../src/layers/product.ts";

describe("launcher ancestor links", () => {
	it("refuses a linked ancestor of the launcher destination", () => {
		const dir = realpathSync(mkdtempSync(join(tmpdir(), "sec4-product-")));
		try {
			const layer = join(dir, "layer");
			mkdirSync(layer);
			writeFileSync(
				join(layer, "layer.json"),
				JSON.stringify({
					name: "guard",
					version: "1.0.0",
					level: 1,
					engine: "*",
					product: { command: "guard", displayName: "Guard", configDir: ".guard" },
				}),
			);
			mkdirSync(join(dir, "real"));
			mkdirSync(join(dir, "real", "bin"));
			symlinkSync(join(dir, "real"), join(dir, "alias"));
			expect(() =>
				writeLauncher(layer, [], join(dir, "alias", "bin"), {
					execPath: process.execPath,
					execArgv: [],
					entry: "entry.js",
				}),
			).toThrow("symbolic links");
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
