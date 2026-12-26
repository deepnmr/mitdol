// vitest: isolated (secret registrations are process-wide)
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { createJobsFeature } from "../../src/layers/jobs.ts";
import { Ledger } from "../../src/layers/ledger.ts";
import { registerSecret } from "../../src/layers/secrets.ts";
import { fixture, layer } from "./support/sec3c-host.ts";

it("018-2 masks only the disk copy, including on rewrite and replay", async () => {
	const f = fixture();
	const jobs = createJobsFeature(f.host);
	const file = join(f.dir, "ledger.jsonl");
	const disk = () => readFileSync(file, "utf8");
	try {
		const secret = "raw-sensitive-value-738";
		const late = "later-sensitive-value-735";
		registerSecret(secret);
		const job = jobs.forLayer(layer).start({ title: "work", run: async () => secret });
		expect((await job.result()).text).toBe(secret);
		expect(f.sendMessage).toHaveBeenCalledWith(
			expect.objectContaining({ content: expect.stringContaining(secret) }),
			expect.anything(),
		);
		f.ledger.add({
			layer: layer.name,
			id: "waiting",
			kind: "job",
			state: "completed",
			title: "work",
			data: { text: secret },
		});
		f.ledger.add({
			layer: layer.name,
			id: "signal:mail:ok",
			kind: "signal",
			state: "accepted",
			title: "mail",
			data: { id: "ok", source: "mail", text: late, delivered: secret, receivedAt: new Date().toISOString() },
		});
		expect(disk()).not.toContain(secret);
		registerSecret(late);
		expect(disk()).toContain(late);
		for (let i = 0; i < 100; i++) f.ledger.update(job.id, { title: "updated" });
		expect(disk()).not.toContain(late);
		expect(f.ledger.get("signal:mail:ok")?.data).toMatchObject({ text: late, delivered: secret });
		const restart = new Ledger({ file, id: "test-session", session: join(f.dir, "session.jsonl") });
		f.host.ledger = () => restart;
		const replay = createJobsFeature(f.host);
		replay.resume();
		expect(f.sendMessage).toHaveBeenLastCalledWith(
			expect.objectContaining({ content: expect.stringContaining("[redacted]") }),
			expect.anything(),
		);
		await replay.dispose();
	} finally {
		await jobs.dispose();
		f.cleanup();
	}
});
