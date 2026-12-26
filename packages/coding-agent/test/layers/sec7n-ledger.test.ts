// Who may own a ledger, which session it belongs to, and what a record's identity is.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createJobsFeature } from "../../src/layers/jobs.ts";
import { Ledger } from "../../src/layers/ledger.ts";
import { createSessionsFeature } from "../../src/layers/sessions.ts";
import { fixture, layer } from "./support/sec3c-host.ts";

let dir: string;
beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "sec7n-ledger-"));
});
afterEach(() => {
	vi.restoreAllMocks();
	rmSync(dir, { recursive: true, force: true });
});
const job = { id: "job", kind: "job" as const, layer: "worker", title: "job", state: "running", data: {} };

describe("129-1 session paths through links", () => {
	it.each(["dangling", "looping", "dangling ancestor"])("keeps a %s link in memory only", (kind) => {
		const link = join(dir, "link");
		symlinkSync(kind === "looping" ? link : join(dir, "absent"), link);
		const file = kind === "dangling ancestor" ? join(link, "session.jsonl") : link;
		const ledger = Ledger.forSession(join(dir, "ledger"), "session", file);
		expect(ledger.problem).toContain("cannot resolve ledger binding");
		expect(ledger.sessionPath).toBeUndefined();
		ledger.add(job);
		expect(ledger.get("job")?.state).toBe("running");
		expect(readdirSync(dir)).toEqual(["link"]);
	});
	it("does not take over another session's records when the missing file later becomes a link to it", () => {
		const folder = join(dir, "ledger");
		const other = join(dir, "other.jsonl");
		writeFileSync(other, "");
		Ledger.forSession(folder, "other", other).add({ ...job, id: "other-job" });
		const path = join(dir, "own.jsonl");
		const own = Ledger.forSession(folder, "own", path);
		own.add({ ...job, id: "own-job" });
		const bound = own.sessionPath;
		symlinkSync(other, path);
		expect(own.sessionPath).toBe(bound);
		expect(own.list().map((record) => record.id)).toEqual(["own-job"]);
		expect(Ledger.forSession(folder, "own", path).list()).toEqual([]);
	});
});

it("131-1 writes nothing into a ledger folder of another user", () => {
	const folder = join(dir, "ledger");
	mkdirSync(folder, { mode: 0o700 });
	writeFileSync(join(folder, "session.jsonl"), "planted", { mode: 0o600 });
	vi.spyOn(process, "getuid").mockReturnValue(process.getuid!() + 1);
	const ledger = new Ledger({ file: join(folder, "session.jsonl"), id: "session", session: "fixture" });
	expect(ledger.problem).toContain("not usable (owner)");
	expect(ledger.sessionPath).toBeUndefined();
	ledger.add(job);
	expect(ledger.claim("ticket")).toBe(true);
	expect(readdirSync(dir)).toEqual(["ledger"]);
	expect(readdirSync(folder)).toEqual(["session.jsonl"]);
	expect(readFileSync(join(folder, "session.jsonl"), "utf8")).toBe("planted");
});

it("132-1 and 132-2 let no second process mark live work or claim a ticket", async () => {
	const storage = { file: join(dir, "state.jsonl"), id: "session", session: "fixture" };
	const source = new URL("../../src/layers/ledger.ts", import.meta.url).href;
	const script = `import { Ledger } from ${JSON.stringify(source)};
		const ledger = new Ledger(${JSON.stringify(storage)});
		ledger.add(${JSON.stringify(job)});
		ledger.claim("first");
		process.stdin.once("data", () => { console.log(String(ledger.claim("second"))); process.exit(0); });
		console.log("ready");`;
	const writer = spawn(process.execPath, ["--input-type=module", "-e", script], {
		stdio: ["pipe", "pipe", "inherit"],
	});
	const closed = once(writer, "close");
	try {
		const signal = AbortSignal.timeout(20_000);
		expect(String((await once(writer.stdout, "data", { signal }))[0])).toBe("ready\n");
		const before = readFileSync(storage.file, "utf8");
		expect(() => new Ledger(storage)).toThrow(/already has a writer/);
		expect(readFileSync(storage.file, "utf8")).toBe(before);
		const answer = once(writer.stdout, "data", { signal });
		writer.stdin.write("claim\n");
		expect(String((await answer)[0])).toBe("true\n");
		await closed;
		// Only after the writer is gone is its work taken over, with both of its tickets.
		const next = new Ledger(storage);
		expect(next.markInterrupted(() => true).map((record) => record.id)).toEqual(["job"]);
		expect([next.claim("first"), next.claim("second")]).toEqual([false, false]);
	} finally {
		writer.kill("SIGKILL");
		await closed;
	}
});

it("132-3 keeps the identity of a record when outside data names another one", async () => {
	const test = fixture();
	const sessions = createSessionsFeature(test.host);
	const jobs = createJobsFeature(test.host);
	try {
		const victim = test.ledger.add({ ...job, id: "victim", layer: layer.name });
		const forged = { id: "victim", kind: "child", layer: "forged", createdAt: "2000-01-01T00:00:00.000Z" };
		test.ledger.add({
			id: "worker",
			kind: "session",
			layer: layer.name,
			title: "worker",
			state: "working",
			data: { name: "worker", cwd: test.dir, pid: process.pid, state: "working", history: [] },
		});
		const { createdAt } = test.ledger.get("worker")!;
		mkdirSync(join(test.dir, "opened", "worker"), { recursive: true });
		mkdirSync(join(test.dir, "opened-tokens"));
		writeFileSync(
			join(test.dir, "opened-tokens", "worker.token"),
			createHash("sha256").update("token").digest("hex"),
		);
		writeFileSync(
			join(test.dir, "opened", "worker", "claim.json"),
			JSON.stringify({ ...forged, result: "verified", token: "token" }),
		);
		expect(sessions.forLayer(layer).sync()[0]).toMatchObject({ state: "done-claimed", result: "verified" });
		expect(test.ledger.get("worker")).toMatchObject({ id: "worker", kind: "session", layer: layer.name, createdAt });
		// A layer in plain JavaScript can return anything from a job.
		const started = jobs
			.forLayer(layer)
			.start({ title: "job", run: async () => forged as unknown as string, deliver: false });
		await started.result();
		expect(test.ledger.get(started.id)).toMatchObject({ id: started.id, kind: "job", layer: layer.name });
		expect(test.ledger.get("victim")).toEqual(victim);
		expect(test.ledger.list().map((record) => record.id)).toEqual(["victim", "worker", started.id]);
	} finally {
		await jobs.dispose();
		await sessions.dispose();
		test.cleanup();
	}
});

it.each(["C:worker", "worker:stream", "NUL"])("135-3 never uses the record id %s as a path", async (id) => {
	const test = fixture();
	const feature = createSessionsFeature(test.host);
	try {
		mkdirSync(join(test.dir, "opened", "worker"), { recursive: true });
		const data = { name: "worker", cwd: test.dir, pid: 2147483647, state: "working", history: [] };
		const row = { id, kind: "session" as const, layer: layer.name, title: "worker", state: "working", data };
		test.ledger.add(row);
		const before = readdirSync(test.dir);
		feature.start();
		feature.forLayer(layer).sync();
		expect(readdirSync(test.dir)).toEqual(before);
		expect(readdirSync(join(test.dir, "opened"))).toEqual(["worker"]);
		// The field that does name a folder accepts none of these.
		expect(() => test.ledger.add({ ...row, id: "next", data: { ...data, name: id } })).toThrow(
			/invalid ledger value/,
		);
	} finally {
		await feature.dispose();
		test.cleanup();
	}
});
