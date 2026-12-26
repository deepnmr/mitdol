// Cancellation must settle every job even when persistence is unavailable.
import { describe, expect, it, vi } from "vitest";
import { createJobsFeature } from "../../src/layers/jobs.ts";
import { fixture, layer } from "./support/sec3c-host.ts";

describe("round 6 job cancellation", () => {
	it("aborts and settles every job when cancellation cannot be persisted", async () => {
		const test = fixture();
		const feature = createJobsFeature(test.host);
		const signals: AbortSignal[] = [];
		const jobs = [1, 2].map((number) =>
			feature.forLayer(layer).start({
				title: `job ${number}`,
				run: (signal) => {
					signals.push(signal);
					return new Promise<string>((resolve) => signal.addEventListener("abort", () => resolve("late")));
				},
			}),
		);
		await Promise.resolve();
		const update = vi.spyOn(test.ledger, "update").mockImplementation(() => {
			throw new Error("storage unavailable");
		});
		try {
			await expect(feature.dispose()).resolves.toBeUndefined();
			expect(signals.map((signal) => signal.aborted)).toEqual([true, true]);
			await expect(Promise.all(jobs.map((job) => job.result()))).resolves.toEqual(
				jobs.map((job) => ({ id: job.id, state: "cancelled", text: "" })),
			);
			expect(test.report.mock.calls.filter((call) => call[2] === "job:cancel")).toHaveLength(2);
		} finally {
			update.mockRestore();
			test.cleanup();
		}
	});
});
