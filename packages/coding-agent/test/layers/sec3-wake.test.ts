// What text from outside the session may add to the conversation, and which failures count toward quarantine.

import { describe, expect, it, vi } from "vitest";
import { LayerDiagnostics } from "../../src/layers/diagnostics.ts";
import type { HostServices } from "../../src/layers/host-services.ts";
import { deliverWake, outsideText } from "../../src/layers/wake.ts";

describe("text from outside the session", () => {
	function deliver(content: string): string {
		const sendMessage = vi.fn();
		deliverWake({ pi: { sendMessage } } as unknown as HostServices, "layer_wake", content, { source: "test" });
		const sent = (sendMessage.mock.calls[0] as [{ content: string }])[0].content;
		return sent;
	}

	it("loses its control characters but keeps line breaks and tabs", () => {
		expect(outsideText("line one\n\tline two\u001b[2J\u0007\u0000 end\u009b")).toBe("line one\n\tline two[2J end");
		expect(deliver("original\u202e")).toBe("original\u202e");
	});

	it("is cut to the limit, saying how much was left out", () => {
		const delivered = outsideText("x".repeat(20_000));
		expect(delivered.startsWith("x".repeat(16_000))).toBe(true);
		expect(delivered).toContain("4000 characters not shown");
		expect(delivered.length).toBeLessThan(16_100);
	});
});

describe("what counts toward quarantine", () => {
	it("counts a layer's own failures, not failures recorded with note", () => {
		const records: string[] = [];
		const diagnostics = new LayerDiagnostics(2, (diagnostic) => records.push(diagnostic.code));
		// Failures whoever talks to the session can cause at will (a tool call, an RPC request, a command, a
		// signal from outside) are recorded only.
		for (let index = 0; index < 10; index++) diagnostics.note("guard", "LAYER_HANDLER_FAILED", "tool:x", "boom");
		expect(diagnostics.isQuarantined("guard")).toBe(false);
		expect(diagnostics.list("guard")).toHaveLength(10);
		diagnostics.report("guard", "LAYER_HANDLER_FAILED", "hook:turn_start", "boom");
		expect(diagnostics.isQuarantined("guard")).toBe(false);
		diagnostics.report("guard", "LAYER_HANDLER_TIMEOUT", "hook:turn_start", "slow");
		expect(diagnostics.isQuarantined("guard")).toBe(true);
		expect(records.filter((code) => code === "LAYER_QUARANTINED")).toHaveLength(1);
	});

	it("keeps only the newest records of a session", () => {
		const diagnostics = new LayerDiagnostics(0, () => {});
		for (let index = 0; index < 620; index++) diagnostics.note("noisy", "LAYER_HANDLER_FAILED", `tool:${index}`, "x");
		const kept = diagnostics.list();
		expect(kept).toHaveLength(500);
		expect(kept[0]?.where).toBe("tool:120");
		expect(kept.at(-1)?.where).toBe("tool:619");
	});
});
