// Background job lifecycle, real session delivery, and durable replay.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/compat";
import { afterEach, describe, expect, it } from "vitest";
import { createJobsFeature } from "../../src/layers/jobs.ts";
import { Ledger } from "../../src/layers/ledger.ts";
import { createFakeHost, deferred, testLayer } from "./support/fake-host.ts";

describe("layer jobs", () => {
	const cleanups: (() => Promise<void>)[] = [];
	afterEach(async () => {
		while (cleanups.length) await cleanups.pop()!();
	});
	async function setup() {
		const host = await createFakeHost();
		const feature = createJobsFeature(host.host);
		cleanups.push(async () => {
			await feature.dispose();
			await host.dispose();
		});
		return { ...host, feature, jobs: feature.forLayer(testLayer) };
	}
	it("wakes an idle session, delivers three simultaneous jobs, and claims each once", async () => {
		const { jobs, feature, session, eventWhen } = await setup();
		const gate = deferred<string>();
		const settled = eventWhen((event) => event.type === "agent_settled");
		const handles = [1, 2, 3].map((n) => jobs.start({ title: `job ${n}`, run: () => gate.promise }));
		gate.resolve("result");
		await Promise.all(handles.map((job) => job.result()));
		await settled;
		for (const job of handles) feature.deliverJobResult(job.id);
		const messages = session.messages.filter(
			(message) => message.role === "custom" && message.customType === "layer_job",
		);
		expect(messages).toHaveLength(3);
		for (const job of handles)
			expect(messages.filter((message) => JSON.stringify(message).includes(job.id))).toHaveLength(1);
		expect(jobs.list().every((job) => job.state === "completed" && job.text === "result")).toBe(true);
	});

	it("steers completion into an active run without starting another run", async () => {
		const { jobs, session, faux, eventWhen } = await setup();
		const entered = deferred<void>();
		const release = deferred<void>();
		faux.setResponses([
			async () => {
				entered.resolve();
				await release.promise;
				return fauxAssistantMessage("first");
			},
			fauxAssistantMessage("after job"),
		]);
		let starts = 0;
		const unsubscribe = session.subscribe((event) => {
			if (event.type === "agent_start") starts++;
		});
		const turn = session.prompt("work");
		await entered.promise;
		const settled = eventWhen((event) => event.type === "agent_settled");
		const job = jobs.start({ title: "mid turn", run: async () => "done" });
		await job.result();
		release.resolve();
		await turn;
		await settled;
		unsubscribe();
		expect(starts).toBe(1);
		expect(
			session.messages.some((message) => message.role === "custom" && JSON.stringify(message).includes(job.id)),
		).toBe(true);
		expect(session.getLastAssistantText()).toBe("after job");
	});

	it("cancels without delivery, suppresses opted-out delivery, and reports run failures", async () => {
		const { jobs, feature, errors, ledger } = await setup();
		const gate = deferred<string>();
		const cancelled = jobs.start({ title: "cancel", run: () => gate.promise });
		cancelled.cancel();
		gate.resolve("late");
		expect((await cancelled.result()).state).toBe("cancelled");
		const suppressed = jobs.start({ title: "quiet", run: async () => "quiet", deliver: false });
		await suppressed.result();
		const failed = jobs.start({
			title: "failure",
			run: async () => {
				throw new Error("broken");
			},
			deliver: false,
		});
		expect(await failed.result()).toMatchObject({ state: "failed", text: "broken" });
		feature.deliverJobResult(cancelled.id);
		feature.resume();
		expect(ledger.claimed(`job:${cancelled.id}`)).toBe(false);
		expect(errors).toHaveLength(1);
		expect(jobs.get(suppressed.id)).toBe(suppressed);
		expect(feature.forLayer({ ...testLayer, name: "other" }).get(suppressed.id)).toBeUndefined();
	});

	it("replays a dead writer, retains completed text, and resumes undelivered results once", async () => {
		const { host, dir, eventWhen, session } = await setup();
		const file = join(dir, "ledger.jsonl");
		const original = new Ledger({ file, id: "test", session: "fixture" });
		original.add({ id: "live", kind: "job", layer: "test", title: "live", state: "running", data: {} });
		original.add({
			id: "done",
			kind: "job",
			layer: "test",
			title: "done",
			state: "completed",
			data: { text: "saved" },
		});
		const lines = readFileSync(file, "utf8")
			.split("\n")
			.filter(Boolean)
			.map((line, index) => {
				if (index === 0) return line;
				const parsed = JSON.parse(line) as { record: { pid: number } };
				parsed.record.pid = 2147483647;
				return JSON.stringify(parsed);
			})
			.join("\n");
		writeFileSync(file, `${lines}\n{"op":`);
		const replay = new Ledger({ file, id: "test", session: "fixture" });
		replay.markInterrupted(() => false);
		const feature = createJobsFeature({ ...host, ledger: () => replay });
		const jobs = feature.forLayer(testLayer);
		expect(jobs.list()).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ id: "live", state: "interrupted" }),
				expect.objectContaining({ id: "done", text: "saved" }),
			]),
		);
		const settled = eventWhen((event) => event.type === "agent_settled");
		feature.resume();
		feature.resume();
		await settled;
		expect(
			session.messages.filter((message) => message.role === "custom" && message.customType === "layer_job"),
		).toHaveLength(1);
		expect(new Ledger({ file, id: "test", session: "fixture" }).claimed("job:done")).toBe(true);
		expect(await jobs.get("live")!.result()).toMatchObject({ state: "interrupted" });
		await feature.dispose();
	});
});
