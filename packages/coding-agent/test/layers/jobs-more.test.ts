// Durable job handles tolerate old ledger data and cancellation at either settlement boundary.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createJobsFeature } from "../../src/layers/jobs.ts";
import { Ledger } from "../../src/layers/ledger.ts";
import { createFakeHost, deferred, testLayer } from "./support/fake-host.ts";

describe("job settlement boundaries", () => {
	const cleanups: (() => Promise<void>)[] = [];
	afterEach(async () => {
		while (cleanups.length) await cleanups.pop()!();
	});
	async function setup(ledger?: Ledger) {
		const host = await createFakeHost({ ledger });
		const feature = createJobsFeature(host.host);
		cleanups.push(async () => {
			await feature.dispose();
			await host.dispose();
		});
		return { ...host, feature, jobs: feature.forLayer(testLayer) };
	}
	it("rejects new jobs after disposal", async () => {
		const { feature, jobs } = await setup();
		await feature.dispose();
		expect(() => jobs.start({ title: "late", run: async () => "result" })).toThrow("disposed");
	});
	it("keeps cancellation final when an active runner rejects a non-Error", async () => {
		const { jobs, errors } = await setup();
		const entered = deferred<void>();
		const release = deferred<void>();
		const job = jobs.start({
			title: "cancel active",
			deliver: false,
			run: async () => {
				entered.resolve();
				await release.promise;
				throw "late rejection";
			},
		});
		await entered.promise;
		job.cancel();
		job.cancel();
		release.resolve();
		expect(await job.result()).toMatchObject({ state: "cancelled", text: "" });
		expect(errors).toHaveLength(0);
	});
	it("serializes a thrown string and ignores cancellation after completion", async () => {
		const { jobs } = await setup();
		const job = jobs.start({
			title: "throw string",
			deliver: false,
			run: async () => {
				throw "string failure";
			},
		});
		expect(await job.result()).toMatchObject({ state: "failed", text: "string failure" });
		job.cancel();
		expect(job.state()).toBe("failed");
	});
	it("drops replay handles with missing or non-string results and preserves valid results", async () => {
		const dir = mkdtempSync(join(tmpdir(), "job-replay-"));
		cleanups.push(async () => rmSync(dir, { recursive: true, force: true }));
		const file = join(dir, "ledger.jsonl");
		const now = new Date().toISOString();
		const lines = [null, { text: 42 }, {}, { text: "saved" }].map((data, index) => {
			const record = {
				id: String(index),
				kind: "job",
				layer: testLayer.name,
				title: "replay",
				state: "completed",
				pid: process.pid,
				createdAt: now,
				updatedAt: now,
				data,
			};
			return JSON.stringify({ op: "put", record });
		});
		const binding = JSON.stringify({ op: "bind", session: "fixture", id: "test" });
		writeFileSync(file, `${binding}\n${lines.join("\n")}\n`, { mode: 0o600 });
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		const { jobs, feature } = await setup(new Ledger({ file, id: "test", session: "fixture" }));
		expect(warn.mock.calls.filter(([message]) => message === "Dropped invalid layer ledger line")).toHaveLength(3);
		for (const id of ["0", "1", "2"]) expect(jobs.get(id)).toBeUndefined();
		expect(readFileSync(file, "utf8").trim()).toBe(`${binding}\n${lines[3]}`);
		const handle = jobs.get("3")!;
		handle.cancel();
		expect(handle.state()).toBe("completed");
		expect(await handle.result()).toMatchObject({ text: "saved" });
		feature.deliverJobResult("absent");
		expect(jobs.get("absent")).toBeUndefined();
	});
});
