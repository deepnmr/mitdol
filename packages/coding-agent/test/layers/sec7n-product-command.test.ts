// The product command ends up in shell text: only plain names pass the manifest.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { APP_NAME, ENGINE_NAME } from "../../src/config.ts";
import { readLayerManifest } from "../../src/layers/product.ts";

it("227-1 refuses a layer's product command with shell characters", () => {
	const dir = mkdtempSync(join(tmpdir(), "sec7n-product-"));
	const read = (command: string) => {
		const product = { command, displayName: "Trial", configDir: ".trial" };
		const manifest = { name: "trial", version: "1.0.0", level: 1, engine: "*", product };
		writeFileSync(join(dir, "layer.json"), JSON.stringify(manifest));
		return readLayerManifest(dir);
	};
	try {
		expect(read("trial")).toMatchObject({ kind: "manifest" });
		for (const command of ['a"b', "a}b", "a`id`", "a$(id)", "a$b", "a\\b", "a;b", "a b", "a\nb", "a\n"])
			expect(read(command), command).toMatchObject({
				kind: "problem",
				message: expect.stringContaining("product_invalid"),
			});
		for (const name of [APP_NAME, ENGINE_NAME]) expect(name).toMatch(/^[A-Za-z0-9._-]+$/);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
