// Every manifest diagnostic is one bounded printable line, including unknown keys.
import { describe, expect, it } from "vitest";
import { manifestText, parseLayerManifest } from "../../src/layers/manifest.ts";

describe("manifest diagnostic unicode", () => {
	it("removes Unicode line separators and invisible formatting", () => {
		expect(manifestText("a\u2028\u2029\u200b\u200d\u2060\ufeffb")).toBe("a??????b");
	});
	it("bounds and cleans unknown and dependency keys at the shared invalid boundary", () => {
		for (const raw of [
			{ name: "guard", [`\x1b\n${"x".repeat(2000)}`]: true },
			{
				name: "guard",
				version: "1.0.0",
				level: 1,
				engine: "^1",
				requires: { [`\x1b\n${"x".repeat(2000)}`]: "invalid" },
			},
		]) {
			const result = parseLayerManifest(raw, 2);
			expect(result.kind).toBe("invalid");
			if (result.kind !== "invalid") throw new Error("expected invalid manifest");
			expect(result.message.length).toBeLessThanOrEqual(80);
			expect(result.message).not.toMatch(/[\x00-\x1f\x7f-\x9f]/);
		}
	});
});
