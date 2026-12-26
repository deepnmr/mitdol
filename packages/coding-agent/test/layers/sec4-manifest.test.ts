import { describe, expect, it } from "vitest";
import { parseLayerManifest } from "../../src/layers/manifest.ts";

describe("manifest diagnostic boundary", () => {
	it("sanitizes and bounds unknown manifest keys", () => {
		const result = parseLayerManifest({ name: "guard", [`\x1b\x07\n${"a".repeat(3000)}`]: true }, 2);
		expect(result).toMatchObject({ kind: "invalid", reason: "unknown_field" });
		if (result.kind !== "invalid") throw new Error("expected rejection");
		expect(result.message.length).toBeLessThanOrEqual(80);
		expect(result.message).not.toMatch(/[\x00-\x1f\x7f-\x9f]/);
	});
});
