// A command burst must drain all pending line admissions before its stream resumes.
import { describe, expect, it } from "vitest";
import { createWatchFeature } from "../../src/layers/watch.ts";
import { eventUntil, fixture, layer } from "./support/sec3c-host.ts";

describe("round 6 command watch continuity", () => {
	it("delivers a late match after several chunks of short lines", async () => {
		const test = fixture();
		const feature = createWatchFeature(test.host);
		try {
			feature.forLayer(layer).command({
				title: "burst",
				command: process.execPath,
				cwd: test.dir,
				args: ["-e", "process.stdout.write('skip\\n'.repeat(15000)+'READY\\n')"],
				pattern: "READY",
			});
			// The exit message precedes the ledger state transition; use that event as the observable end.
			const exited = eventUntil(test.events, "message", () =>
				test.sendMessage.mock.calls.some((call) =>
					String((call as unknown as [{ content: string }])[0].content).includes("exited with code"),
				),
			);
			await exited;
			await feature.dispose();
			expect(test.sendMessage).toHaveBeenCalledWith(
				expect.objectContaining({ content: "burst: READY" }),
				expect.anything(),
			);
		} finally {
			await feature.dispose();
			test.cleanup();
		}
	});
});
