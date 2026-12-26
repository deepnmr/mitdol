// Failed session delivery preserves the job result and leaves its ticket available for replay.
import { describe, expect, it, vi } from "vitest";
import { createJobsFeature } from "../../src/layers/jobs.ts";
import { fixture, layer } from "./support/sec3c-host.ts";

describe("round 5 job delivery", () => {
	it("reports a failed delivery without losing the result or claiming its ticket", async () => {
		const test = fixture();
		const feature = createJobsFeature(test.host);
		try {
			test.sendMessage.mockImplementationOnce(() => {
				throw new Error("delivery failed");
			});
			const job = feature.forLayer(layer).start({ title: "work", run: async () => "finished" });
			// A bounded failure makes a dangling result observable rather than leaving the test pending.
			const result = await Promise.race([
				job.result(),
				new Promise<never>((_, reject) => {
					const timer = setTimeout(() => reject(new Error("job result did not settle")), 1000);
					void job.result().then(() => clearTimeout(timer));
				}),
			]);
			expect(result).toMatchObject({ state: "completed", text: "finished" });
			expect(test.ledger.claimed(`job:${job.id}`)).toBe(false);
			expect(test.report).toHaveBeenCalledWith(layer.name, "LAYER_HANDLER_FAILED", "job:deliver", expect.any(Error));
			feature.resume();
			expect(test.ledger.claimed(`job:${job.id}`)).toBe(true);
			feature.resume();
			expect(test.sendMessage).toHaveBeenCalledTimes(2);
		} finally {
			await feature.dispose();
			test.cleanup();
			vi.restoreAllMocks();
		}
	});
});
