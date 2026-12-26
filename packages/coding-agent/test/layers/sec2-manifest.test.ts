import { describe, expect, it } from "vitest";
import { parseLayerManifest } from "../../src/layers/manifest.ts";

const manifest = { name: "safe-layer", version: "1.0.0", level: 1, engine: "*" };

describe("manifest security boundaries", () => {
	it.each(["C:evil.ts", "C:\\evil.ts", "\\evil.ts", "..\\evil.ts"])("rejects Windows entry path %s", (main) => {
		expect(parseLayerManifest({ ...manifest, main }, 2).kind).toBe("invalid");
	});
	it.each(["hello\u001b]52;c;abc", "hello\nworld", "hello\u202eworld"])(
		"rejects unsafe display names",
		(displayName) => {
			expect(
				parseLayerManifest({ ...manifest, product: { command: "safe", displayName, configDir: ".safe" } }, 2).kind,
			).toBe("invalid");
		},
	);
	it("does not retain unsafe names or diagnostic strings", () => {
		const result = parseLayerManifest({ ...manifest, name: "\u001b[2Jbad" }, 2);
		expect(result.kind === "invalid" && result.name).toBeUndefined();
		const unknown = parseLayerManifest({ ...manifest, ["\u001b".repeat(200)]: true }, 2);
		expect(unknown.kind).toBe("invalid");
		if (unknown.kind === "invalid") {
			expect(unknown.message.length).toBeLessThanOrEqual(80);
			expect(unknown.message).not.toMatch(/[\u0000-\u001f\u007f-\u009f]/);
		}
	});
	it("reserves the engine owner name", () => {
		expect(parseLayerManifest({ ...manifest, name: "engine" }, 2).kind).toBe("invalid");
	});
});
