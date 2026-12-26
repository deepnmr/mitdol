// Launcher validation must precede directory creation.
// vitest: isolated (product state is cached per process)
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { writeLauncher } from "../../src/layers/product.ts";

describe("launcher parent validation", () => {
	it("does not create directories through an existing linked ancestor", () => {
		const dir = realpathSync(mkdtempSync(join(tmpdir(), "sec5h-product-")));
		try {
			const layer = join(dir, "layer");
			const target = join(dir, "target");
			mkdirSync(layer);
			mkdirSync(target);
			writeFileSync(
				join(layer, "layer.json"),
				JSON.stringify({
					name: "trial-layer",
					version: "1.0.0",
					level: 1,
					engine: "*",
					product: { command: "trial", displayName: "Trial", configDir: ".trial" },
				}),
			);
			symlinkSync(target, join(dir, "alias"));
			expect(() =>
				writeLauncher(layer, [], join(dir, "alias", "new", "bin"), {
					execPath: process.execPath,
					execArgv: [],
					entry: "entry.js",
				}),
			).toThrow(/symbolic link/);
			expect(existsSync(join(target, "new"))).toBe(false);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
