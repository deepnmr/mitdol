// A crash between handing a result to the session and recording it gives one flagged redelivery, never two.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { HostServices } from "../../src/layers/host-services.ts";
import { createJobsFeature } from "../../src/layers/jobs.ts";
import { Ledger } from "../../src/layers/ledger.ts";
import { createWakeFeature, wakeInboxDir } from "../../src/layers/wake.ts";
import { eventUntil, fixture, layer } from "./support/sec3c-host.ts";

type Sent = { content: string; details: { id?: string; redelivered?: boolean } };

/** The ledger as a restarted process opens it: a new object over the same file. */
function restarted(dir: string): Ledger {
	return new Ledger({ file: join(dir, "ledger.jsonl"), id: "test-session", session: join(dir, "session.jsonl") });
}

describe("two-step result delivery", () => {
	it("redelivers a job result once, flagged, under the same id after a crash in the delivery window", () => {
		const test = fixture();
		try {
			// The state a process killed between the two writes leaves: result stored, "delivering" without "delivered".
			test.ledger.add({
				id: "job-1",
				kind: "job",
				layer: layer.name,
				title: "work",
				state: "completed",
				data: { text: "result" },
			});
			test.ledger.claim("job:job-1:delivering");
			for (const _restart of [1, 2]) {
				const ledger = restarted(test.dir);
				const sent: Sent[] = [];
				const host = {
					...test.host,
					ledger: () => ledger,
					pi: { sendMessage: (message: Sent) => sent.push(message) },
				} as unknown as HostServices;
				createJobsFeature(host).resume();
				if (_restart === 1) {
					expect(sent).toHaveLength(1);
					expect(sent[0]!.details).toEqual({ id: "job-1", redelivered: true });
					expect(sent[0]!.content).toMatch(/^This result may already have been delivered before a restart/);
					expect(ledger.claimed("job:job-1")).toBe(true);
				} else expect(sent).toHaveLength(0);
			}
		} finally {
			test.cleanup();
		}
	});

	it("delivers a fresh job result exactly once, not flagged", async () => {
		const test = fixture();
		const feature = createJobsFeature(test.host);
		try {
			const job = feature.forLayer(layer).start({ title: "work", run: async () => "done" });
			await job.result();
			feature.resume();
			feature.deliverJobResult(job.id);
			expect(test.sendMessage).toHaveBeenCalledTimes(1);
			const [message] = test.sendMessage.mock.calls[0] as unknown as [Sent];
			expect(message.details).toEqual({ id: job.id, redelivered: false });
		} finally {
			await feature.dispose();
			test.cleanup();
		}
	});

	it("redelivers an outside signal once, flagged, after a crash in the delivery window", async () => {
		const test = fixture();
		const feature = createWakeFeature(test.host);
		const folder = wakeInboxDir(test.dir, "test-session");
		let handled = 0;
		feature.forLayer(layer).registerSource("mail", () => {
			handled++;
			return "rewritten";
		});
		feature.start();
		await feature.dispose();
		// The signal file is still there and its ticket says "delivering": the crash came before the answer.
		test.ledger.add({
			id: "signal:one.signal",
			kind: "signal",
			layer: layer.name,
			state: "accepted",
			title: "mail",
			data: {
				source: "mail",
				id: "one",
				text: "hello",
				receivedAt: new Date().toISOString(),
				delivered: "rewritten",
			},
		});
		test.ledger.claim("signal:mail:one:delivering");
		writeFileSync(join(folder, "one.signal"), JSON.stringify({ source: "mail", id: "one", text: "hello" }));
		try {
			const done = eventUntil(test.events, "message", () => test.sendMessage.mock.calls.length === 1);
			feature.start();
			await done;
			await feature.dispose();
			const [message] = test.sendMessage.mock.calls[0] as unknown as [Sent];
			expect(message.details).toMatchObject({ id: "one", redelivered: true });
			expect(message.content).toContain("rewritten");
			// The handler, which may act outside, is not run again for a redelivery.
			expect(handled).toBe(0);
			// "delivered" is recorded, so a later copy of the signal is answered as a duplicate (sec4-wake, wake tests).
			expect(test.ledger.claimed("signal:mail:one")).toBe(true);
		} finally {
			await feature.dispose();
			test.cleanup();
		}
	});
});
