// Diagnostics preserve attribution and quarantine only repeated execution failures.
import { describe, expect, it } from "vitest";
import { LayerDiagnostics, messageOf } from "../../src/layers/diagnostics.ts";
import type { LayerDiagnostic } from "../../src/layers/errors.ts";

describe("layer failure accounting", () => {
	it("counts each execution failure, quarantines once, and keeps reporting afterward", () => {
		const records: LayerDiagnostic[] = [];
		const diagnostics = new LayerDiagnostics(3, (record) => records.push(record));
		diagnostics.report("alpha", "LAYER_CONFLICT", "tool:name", "refused");
		diagnostics.report("alpha", "LAYER_HANDLER_FAILED", "hook:start", new Error("first"));
		diagnostics.report("beta", "LAYER_HANDLER_FAILED", "tool:test", "other");
		diagnostics.report("alpha", "LAYER_HANDLER_TIMEOUT", "hook:end", "second");
		expect(diagnostics.isQuarantined("alpha")).toBe(false);
		diagnostics.report("alpha", "LAYER_UNHANDLED_REJECTION", "async", "third");
		expect(diagnostics.isQuarantined("alpha")).toBe(true);
		expect(diagnostics.isQuarantined("beta")).toBe(false);
		diagnostics.report("alpha", "LAYER_HANDLER_FAILED", "tool:test", "fourth");
		expect(records.filter((record) => record.code === "LAYER_QUARANTINED")).toHaveLength(1);
		expect(records.at(-2)).toMatchObject({
			layer: "alpha",
			message: "3 failures in this session; its hooks are no longer called",
		});
		expect(diagnostics.list()).toEqual(records);
		expect(diagnostics.list("beta")).toEqual([expect.objectContaining({ message: "other", at: expect.any(Number) })]);
		const copy = diagnostics.list();
		copy.length = 0;
		expect(diagnostics.list()).toHaveLength(7);
		expect(diagnostics.list("absent")).toEqual([]);
	});
});

describe("thrown values", () => {
	it("renders errors and non-error rejection reasons", () => {
		expect(messageOf(new Error("broken"))).toBe("broken");
		expect(messageOf(undefined)).toBe("undefined");
		expect(messageOf(null)).toBe("null");
		expect(messageOf(42)).toBe("42");
	});
});
