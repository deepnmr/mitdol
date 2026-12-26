import { describe, expect, it } from "vitest";
import { type ManifestInvalidReason, parseLayerManifest } from "../../src/layers/manifest.ts";

const valid = { name: "work-layer", version: "1.2.3", level: 1, engine: "^1.0.0" };

describe("parseLayerManifest", () => {
	it("accepts a minimal manifest and fills the defaults", () => {
		const result = parseLayerManifest(valid, 2);
		expect(result).toEqual({
			kind: "ok",
			manifest: { ...valid, requires: {}, main: "index.ts", product: undefined },
		});
	});

	it("accepts requires, main and a product face", () => {
		const result = parseLayerManifest(
			{
				...valid,
				level: 2,
				requires: { "base-layer": "^1.0.0" },
				main: "src/entry.ts",
				product: { command: "run-it", displayName: "Run It", configDir: ".run-it" },
				description: "free text",
			},
			2,
		);
		expect(result.kind).toBe("ok");
		if (result.kind !== "ok") return;
		expect(result.manifest.requires).toEqual({ "base-layer": "^1.0.0" });
		expect(result.manifest.main).toBe("src/entry.ts");
		expect(result.manifest.product).toEqual({ command: "run-it", displayName: "Run It", configDir: ".run-it" });
	});

	const invalidCases: [ManifestInvalidReason, unknown][] = [
		["not_an_object", ["a", "list"]],
		["name_missing", { ...valid, name: undefined }],
		["name_format", { ...valid, name: "Has Spaces" }],
		["version_invalid", { ...valid, version: "one" }],
		["level_not_integer", { ...valid, level: 1.5 }],
		["level_out_of_range", { ...valid, level: 3 }],
		["engine_missing", { ...valid, engine: undefined }],
		["engine_invalid_range", { ...valid, engine: "not a range" }],
		["requires_not_object", { ...valid, requires: ["other"] }],
		["requires_invalid_range", { ...valid, requires: { other: "???" } }],
		["requires_self", { ...valid, requires: { "work-layer": "^1.0.0" } }],
		["main_outside_folder", { ...valid, main: "../escape.ts" }],
		["product_invalid", { ...valid, product: { command: "Bad Name", displayName: "x", configDir: ".x" } }],
		["unknown_field", { ...valid, surprise: true }],
	];

	it.each(invalidCases)("refuses a manifest with reason %s", (reason, raw) => {
		const result = parseLayerManifest(raw, 2);
		expect(result.kind).toBe("invalid");
		if (result.kind !== "invalid") return;
		expect(result.reason).toBe(reason);
		expect(result.message.length).toBeGreaterThan(0);
	});

	it("refuses level 0, an absolute main, and a product folder without a dot", () => {
		expect(parseLayerManifest({ ...valid, level: 0 }, 2)).toMatchObject({ reason: "level_out_of_range" });
		expect(parseLayerManifest({ ...valid, main: "/abs/index.ts" }, 2)).toMatchObject({
			reason: "main_outside_folder",
		});
		expect(
			parseLayerManifest({ ...valid, product: { command: "ok", displayName: "Ok", configDir: "nodot" } }, 2),
		).toMatchObject({ reason: "product_invalid" });
	});

	it("reports the name with a refusal when the name itself was readable", () => {
		expect(parseLayerManifest({ ...valid, version: "x" }, 2)).toMatchObject({ name: "work-layer" });
		expect(parseLayerManifest(null, 2)).toMatchObject({ reason: "not_an_object", name: undefined });
	});
});
