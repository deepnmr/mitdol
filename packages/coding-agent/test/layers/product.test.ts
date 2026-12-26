// Product faces and executable launchers use the layer's manifest.
// vitest: isolated (product face is cached on first read)
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BRAND } from "../../src/brand.generated.ts";
import type * as Product from "../../src/layers/product.ts";

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
function fixture(product = true) {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), "small-product-")));
	dirs.push(dir);
	const layer = join(dir, "layer's folder");
	mkdirSync(layer);
	const manifest = {
		name: "small-product",
		version: "2.3.4",
		level: 1,
		engine: "*",
		...(product
			? { product: { command: "smallcmd", displayName: "Small Product", configDir: ".small-product" } }
			: {}),
	};
	writeFileSync(join(layer, "layer.json"), JSON.stringify(manifest));
	return { dir, layer };
}
async function fresh() {
	vi.resetModules();
	return vi.importActual<typeof Product>("../../src/layers/product.ts");
}

describe("product face", () => {
	it.each([undefined, ""])("uses the engine face without a product path (%s)", async (path) => {
		vi.stubEnv("PI_PRODUCT_LAYER", path);
		vi.stubEnv("PI_PRODUCT_LAYERS", undefined);
		const api = await fresh();
		expect(api.productFace()).toBeUndefined();
		expect(api.productProblem()).toBeUndefined();
		expect(api.versionLine()).toBe(BRAND.version);
		expect(api.productLayerPaths()).toEqual([]);
	});

	it("reads and caches a layer's command, display name, version and config folder", async () => {
		const { layer } = fixture();
		vi.stubEnv("PI_PRODUCT_LAYER", layer);
		vi.stubEnv("PI_PRODUCT_LAYERS", `${delimiter}lower${delimiter}${layer}${delimiter}`);
		const api = await fresh();
		expect(api.productFace()).toEqual({
			layer: "small-product",
			version: "2.3.4",
			command: "smallcmd",
			displayName: "Small Product",
			configDir: ".small-product",
		});
		expect(api.productProblem()).toBeUndefined();
		expect(api.versionLine()).toBe(`Small Product 2.3.4 (${BRAND.displayName} ${BRAND.version})`);
		expect(api.productLayerPaths()).toEqual(["lower", layer]);
		vi.stubEnv("PI_PRODUCT_LAYER", "");
		expect(api.productFace()?.command).toBe("smallcmd");
	});

	it("reports a missing manifest or a layer without a product", async () => {
		const { layer } = fixture(false);
		vi.stubEnv("PI_PRODUCT_LAYER", layer);
		let api = await fresh();
		expect(api.productFace()).toBeUndefined();
		expect(api.productProblem()).toContain("declares no product");
		vi.stubEnv("PI_PRODUCT_LAYER", join(layer, "missing"));
		api = await fresh();
		expect(api.productProblem()).toContain("does not exist");
	});
});

describe("product manifests", () => {
	it("reports malformed JSON and invalid manifests", async () => {
		const { layer } = fixture();
		const api = await fresh();
		writeFileSync(join(layer, "layer.json"), "{");
		expect(api.readLayerManifest(layer)).toMatchObject({
			kind: "problem",
			message: expect.stringContaining("layer.json:"),
		});
		writeFileSync(join(layer, "layer.json"), JSON.stringify({ name: "valid-name", version: "bad" }));
		expect(api.readLayerManifest(layer)).toMatchObject({
			kind: "problem",
			message: expect.stringContaining("version_invalid"),
		});
	});
});

describe("product launcher", () => {
	it("writes executable shell quoting and forwards arguments and branded environment", async () => {
		const { dir, layer } = fixture();
		const lower = join(dir, "lower");
		mkdirSync(lower);
		const entry = join(dir, "probe's file.cjs");
		writeFileSync(
			entry,
			`console.log(JSON.stringify({args:process.argv.slice(2),layer:process.env[${JSON.stringify(`${BRAND.envPrefix}_PRODUCT_LAYER`)}],layers:process.env[${JSON.stringify(`${BRAND.envPrefix}_PRODUCT_LAYERS`)}]}));`,
		);
		const api = await fresh();
		const path = api.writeLauncher(layer, [lower], join(dir, "bin"), {
			execPath: process.execPath,
			execArgv: ["--no-warnings"],
			entry,
		});
		expect(path).toBe(join(dir, "bin", "smallcmd"));
		// Private to its owner: the launcher fixes the layer folders a session starts with.
		expect(statSync(path).mode & 0o777).toBe(0o700);
		expect(readFileSync(path, "utf8")).toContain("#!/bin/sh\n");
		expect(JSON.parse(execFileSync(path, ["hello world", "it's quoted"], { encoding: "utf8" }))).toEqual({
			args: ["hello world", "it's quoted"],
			layer,
			layers: [lower, layer].join(delimiter),
		});
	});

	it("refuses missing and nonproduct layers", async () => {
		const { dir, layer } = fixture(false);
		const api = await fresh();
		const engine = { execPath: process.execPath, execArgv: [], entry: "entry.ts" };
		expect(() => api.writeLauncher(layer, [], dir, engine)).toThrow(/declares no product/);
		expect(() => api.writeLauncher(join(dir, "missing"), [], dir, engine)).toThrow(/does not exist/);
	});
});
