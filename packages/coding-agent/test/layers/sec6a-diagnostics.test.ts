// Diagnostic observers and thrown values cannot interrupt layer isolation.
import { describe, expect, it } from "vitest";
import { LayerDiagnostics, messageOf } from "../../src/layers/diagnostics.ts";

describe("round 6 diagnostic boundaries", () => {
	it("counts failures and quarantines even when the record sink throws", () => {
		const diagnostics = new LayerDiagnostics(2, () => {
			throw new Error("closed stream");
		});
		expect(() => {
			diagnostics.report("guard", "LAYER_HANDLER_FAILED", "hook", new Error("first"));
			diagnostics.report("guard", "LAYER_HANDLER_FAILED", "hook", new Error("second"));
		}).not.toThrow();
		expect(diagnostics.isQuarantined("guard")).toBe(true);
	});
	it("formats hostile thrown values without throwing again", () => {
		const hostile = Object.create(null);
		const error = new Error("original");
		Object.defineProperty(error, "message", {
			get: () => {
				throw new Error("getter");
			},
		});
		for (const value of [hostile, error]) expect(messageOf(value)).toBe("Unknown error");
	});
	it("cleans and bounds diagnostic metadata before publishing", () => {
		const diagnostics = new LayerDiagnostics(5, () => {});
		diagnostics.note(
			`layer\x07${"x".repeat(1000)}`,
			"LAYER_HANDLER_FAILED",
			`where\x1b[2J${"x".repeat(1000)}`,
			"failure",
		);
		const record = diagnostics.list()[0]!;
		expect(record.layer).not.toContain("\x07");
		expect(record.where).not.toContain("\x1b");
		expect(record.layer.length).toBeLessThanOrEqual(500);
		expect(record.where!.length).toBeLessThanOrEqual(500);
	});
});
