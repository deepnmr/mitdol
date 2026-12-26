// Wake regressions through the sender and consumer, including the interval before readiness.
import * as fs from "node:fs";

vi.mock("node:fs", async (original) => {
	const actual = await original<typeof fs>();
	return { ...actual, lstatSync: vi.fn(actual.lstatSync), unlinkSync: vi.fn(actual.unlinkSync) };
});

import {
	chmodSync,
	existsSync,
	mkdirSync,
	readdirSync,
	renameSync,
	statSync,
	symlinkSync,
	utimesSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { ENV_AGENT_DIR } from "../../src/config.ts";
import { createWakeFeature, runWake, wakeInboxDir } from "../../src/layers/wake.ts";
import { eventUntil, fixture, layer } from "./support/sec3c-host.ts";

const cleanups: (() => Promise<void>)[] = [];
const statOriginal = vi.mocked(fs.lstatSync).getMockImplementation()!;
const unlinkOriginal = vi.mocked(fs.unlinkSync).getMockImplementation()!;
afterEach(() => {
	vi.mocked(fs.lstatSync).mockImplementation(statOriginal);
	vi.mocked(fs.unlinkSync).mockImplementation(unlinkOriginal);
});
afterEach(async () => {
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
	while (cleanups.length) await cleanups.pop()?.();
});
function setup() {
	const f = fixture();
	const feature = createWakeFeature(f.host);
	cleanups.push(async () => {
		await feature.dispose();
		f.cleanup();
	});
	const folder = wakeInboxDir(f.dir, "test-session");
	vi.stubEnv(ENV_AGENT_DIR, f.dir);
	const log = vi.spyOn(console, "log").mockImplementation(() => {});
	const send = (id: string, source = "mail") =>
		runWake(["test-session", "--source", source, "--id", id, "--text", "private", "--timeout", "1000"]);
	return { ...f, feature, folder, send, log };
}
it("191-1 ignores directory-shaped pending files and receipts", async () => {
	const f = setup();
	mkdirSync(f.folder, { recursive: true });
	for (let i = 0; i < 1024; i++) mkdirSync(join(f.folder, `${i}.signal`));
	const receipt = join(f.folder, "good.answer");
	writeFileSync(receipt, "ok");
	expect(await f.send("one")).toBe(0);
	expect(existsSync(receipt)).toBe(true);
	mkdirSync(join(f.folder, "bad.answer"));
	utimesSync(join(f.folder, "bad.answer"), 1, 1);
	for (let i = 0; i < 1024; i++) writeFileSync(join(f.folder, `${i}.answer`), "ok");
	expect(await f.send("two")).toBe(0);
	expect(readdirSync(f.folder).filter((n) => n.endsWith(".answer") && n !== "bad.answer")).toHaveLength(1022);
});
it("193-1 leaves directories in place and expires future receipts", async () => {
	const f = setup();
	f.feature.start();
	await f.feature.dispose();
	const bad = join(f.folder, "bad.answer");
	mkdirSync(bad);
	utimesSync(bad, 1, 1);
	const future = join(f.folder, "future.answer");
	writeFileSync(future, "ok");
	utimesSync(future, 1, Date.now() / 1000 + 90000);
	f.feature.start();
	await new Promise<void>((resolve) => setImmediate(resolve));
	expect(existsSync(bad)).toBe(true);
	expect(existsSync(future)).toBe(false);
	expect(f.report).toHaveBeenCalledTimes(1);
});
it.each(["parent", "inbox"])("194-1 refuses %s links without changing the target", (kind) => {
	const f = setup();
	const victim = join(f.dir, "victim");
	mkdirSync(victim);
	chmodSync(victim, 0o755);
	if (kind === "parent") symlinkSync(victim, join(f.dir, "wake"));
	else {
		mkdirSync(f.folder, { recursive: true });
		const original = vi.mocked(fs.lstatSync).getMockImplementation()!;
		let swapped = false;
		vi.mocked(fs.lstatSync).mockImplementation(((path: string, options: undefined) => {
			const state = original(path, options);
			if (!swapped && path === f.folder) {
				swapped = true;
				renameSync(path, `${path}.old`);
				symlinkSync(victim, path);
			}
			return state;
		}) as typeof fs.lstatSync);
	}
	expect(() => f.feature.start()).toThrow();
	expect(statSync(victim).mode & 0o777).toBe(0o755);
	expect(readdirSync(victim)).toEqual([]);
});
it("192-1 queues after mkdir, waits for source registration then diagnoses only unknown ids", async () => {
	const f = setup();
	mkdirSync(f.folder, { recursive: true });
	expect(await f.send("one")).toBe(0);
	f.feature.prepare();
	expect(await f.send("miss", "absent")).toBe(0);
	expect(await f.send("two")).toBe(0);
	expect(await f.send("one")).toBe(0);
	expect(f.log.mock.calls.map(([s]) => s)).toEqual(["queued", "queued", "queued", "queued"]);
	const ids: string[] = [];
	f.feature.forLayer(layer).registerSource("mail", (signal) => {
		ids.push(signal.id);
	});
	expect(f.ledger.list()).toEqual([]);
	f.feature.ready();
	await eventUntil(f.events, "message", () => ids.length === 2);
	expect(await f.send("one")).toBe(0);
	expect(f.log).toHaveBeenLastCalledWith("duplicate");
	expect(ids).toEqual(["one", "two"]);
	expect(f.report).toHaveBeenCalledTimes(1);
	const diagnostic = String(f.report.mock.calls[0]?.[3]);
	expect(diagnostic).toMatch(/absent.*miss/);
	expect(diagnostic).not.toContain("private");
	expect(await f.send("later", "absent")).toBe(1);
	expect(f.log).toHaveBeenLastCalledWith("rejected: unknown source");
});
it("194-2 accepts two 128-character identity fields without truncating either", async () => {
	const f = setup();
	const source = "s".repeat(128);
	const id = "x".repeat(128);
	f.feature.forLayer(layer).registerSource(source, () => undefined);
	f.feature.start();
	expect(await f.send(id, source)).toBe(0);
	expect(f.ledger.get(`signal:${source}:${id}`)?.data).toMatchObject({ source, id });
});
it("194-2 persists both ids under a reused filename and retries the second with its own text", async () => {
	const f = setup();
	f.feature.forLayer(layer).registerSource("mail", (s) => `processed ${s.id}`);
	f.feature.start();
	await f.feature.dispose();
	const path = join(f.folder, "same.signal");
	const messages: unknown[] = [];
	let interrupt = false;
	f.host.pi.sendMessage = (m) => {
		messages.push(m);
		f.events.emit("sent");
		if (interrupt) throw Error("interrupted");
	};
	for (const [i, id] of ["first", "second", "second"].entries()) {
		interrupt = i === 1;
		writeFileSync(path, JSON.stringify({ source: "mail", id, text: id }));
		f.feature.start();
		await new Promise<void>((resolve) => setImmediate(resolve));
		await f.feature.dispose();
		if (i === 1) expect(f.ledger.list("signal")).toHaveLength(2);
	}
	expect(messages[2]).toMatchObject({ content: "processed second", details: { redelivered: true, id: "second" } });
});
it("196-3 returns a receipt that vanishes during removal", async () => {
	const f = setup();
	f.feature.forLayer(layer).registerSource("mail", () => undefined);
	f.feature.start();
	const original = vi.mocked(fs.unlinkSync).getMockImplementation()!;
	let raced = false;
	vi.mocked(fs.unlinkSync).mockImplementation((path) => {
		if (String(path).endsWith(".answer")) {
			raced = true;
			original(path);
		}
		original(path);
	});
	expect(await f.send("one")).toBe(0);
	expect(raced).toBe(true);
	expect(f.log).toHaveBeenLastCalledWith("accepted");
});
it("195-1 does not admit a second consumer sharing the same ledger", async () => {
	const f = setup();
	const second = createWakeFeature(f.host);
	try {
		f.feature.start();
		second.start();
		await second.dispose();
		expect(f.report).toHaveBeenCalledWith(
			expect.anything(),
			"LAYER_CONFLICT",
			"wake:owner",
			expect.stringContaining(String(process.pid)),
		);
		expect(existsSync(join(f.folder, "owner.json"))).toBe(true);
	} finally {
		await second.dispose();
	}
});
