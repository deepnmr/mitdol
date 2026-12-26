// Output transport failures remain outside layer callbacks.
import { describe, expect, it, vi } from "vitest";
import { publishLayerOutput, subscribeLayerOutput } from "../../src/layers/output.ts";

describe("round 6 output failure isolation", () => {
	it("reports a failed listener and still delivers to the remaining listeners", () => {
		const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
		const offBroken = subscribeLayerOutput(() => {
			throw new Error("broken transport");
		});
		const received = vi.fn();
		const offHealthy = subscribeLayerOutput(received);
		try {
			const record = { type: "layer_event", layer: "sample", name: "ready", data: 1 };
			expect(() => publishLayerOutput(record)).not.toThrow();
			expect(received).toHaveBeenCalledWith(record);
			expect(warning).toHaveBeenCalledWith("Layer output listener failed");
		} finally {
			offBroken();
			offHealthy();
			warning.mockRestore();
		}
	});
});
