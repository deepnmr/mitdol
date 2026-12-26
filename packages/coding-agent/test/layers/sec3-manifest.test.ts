import { describe, expect, it } from "vitest";
import { parseLayerManifest } from "../../src/layers/manifest.ts";

describe("round 3 manifest diagnostics", () => {
	it("bounds and sanitizes unknown field diagnostics", () => {
		const result = parseLayerManifest({ name: "trial", [`\u001b[2J\u202e${"x".repeat(1000)}`]: true }, 2);
		expect(result.kind).toBe("invalid");
		if (result.kind !== "invalid") throw new Error("expected invalid manifest");
		expect(result.reason).toBe("unknown_field");
		expect(result.message.length).toBeLessThanOrEqual(80);
		expect(result.message).not.toMatch(/[\u001b\u202e]/);
	});
});
