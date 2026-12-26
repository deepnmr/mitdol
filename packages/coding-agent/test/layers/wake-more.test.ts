// In-process wake CLI covers argument validation and durable owner receipts.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ENV_AGENT_DIR } from "../../src/config.ts";
import { createWakeFeature, runWake, wakeInboxDir } from "../../src/layers/wake.ts";
import { createWakeHost, layer } from "./support/wake-host.ts";

describe("wake CLI validation and receipts", () => {
	const cleanups: (() => Promise<void>)[] = [];
	afterEach(async () => {
		while (cleanups.length) await cleanups.pop()!();
		vi.restoreAllMocks();
		vi.unstubAllEnvs();
	});
	async function setup() {
		const test = await createWakeHost();
		cleanups.push(() => test.dispose());
		vi.stubEnv(ENV_AGENT_DIR, test.dir);
		vi.spyOn(console, "log").mockImplementation(() => {});
		vi.spyOn(console, "error").mockImplementation(() => {});
		const feature = createWakeFeature(test.host);
		cleanups.push(() => feature.dispose());
		const id = test.runtime.session.sessionId;
		const args = [id, "--source", "mail", "--id", "one", "--text", "hello"];
		return { ...test, feature, id, args };
	}
	it("rejects malformed options, identifiers, text and timeouts", async () => {
		const { args } = await setup();
		for (const input of [
			[],
			["session", "--unknown", "value"],
			["session", "--source"],
			[...args, "--id", "two"],
			[...args, "--timeout", "0"],
			[...args, "--timeout", "1.5"],
			["../escape", ...args.slice(1)],
			[args[0]!, "--source", "bad/source", "--id", "one", "--text", "hello"],
			[args[0]!, "--source", "mail", "--id", "bad/id", "--text", "hello"],
			[...args.slice(0, -1), "x".repeat(65537)],
		])
			expect(await runWake(input)).toBe(1);
		expect(() => wakeInboxDir("ignored", "../escape")).toThrow("invalid session id");
	});
	it("rejects an unknown session without creating an inbox", async () => {
		const { dir, args } = await setup();
		expect(await runWake(["unknown-session", ...args.slice(1)])).toBe(1);
		expect(console.error).toHaveBeenLastCalledWith("unknown session: no wake inbox");
		expect(existsSync(wakeInboxDir(dir, "unknown-session"))).toBe(false);
	});
	it("queues in an existing inbox with a malformed or dead owner", async () => {
		const { dir, args, id } = await setup();
		const folder = wakeInboxDir(dir, id);
		mkdirSync(folder, { recursive: true });
		for (const owner of ["broken", "null", "{}", '{"pid":"text"}', '{"pid":2147483647}']) {
			writeFileSync(join(folder, "owner.json"), owner);
			expect(await runWake(args)).toBe(0);
			expect(console.log).toHaveBeenLastCalledWith("queued");
		}
		expect(readdirSync(folder).filter((name) => name.endsWith(".signal"))).toHaveLength(5);
	});
	it("times out when a live owner does not consume a signal", async () => {
		const { dir, args, id } = await setup();
		const folder = wakeInboxDir(dir, id);
		mkdirSync(folder, { recursive: true });
		writeFileSync(join(folder, "owner.json"), JSON.stringify({ pid: process.pid }));
		expect(await runWake([...args, "--timeout", "10"])).toBe(1);
		expect(console.error).toHaveBeenLastCalledWith("wake receipt timeout");
	});
	it("acknowledges accepted, duplicate and rejected signals while dropping invalid files", async () => {
		const { feature, dir, id, args, errors } = await setup();
		const folder = wakeInboxDir(dir, id);
		feature.start();
		await feature.dispose();
		const invalid = join(folder, "000-invalid.signal");
		writeFileSync(invalid, JSON.stringify({ source: "mail", id: 5, text: "invalid" }));
		feature.forLayer(layer).registerSource("mail", () => {
			throw new Error("source failed");
		});
		expect(() => feature.forLayer(layer).registerSource("bad/source", () => null)).toThrow("invalid wake source");
		expect(feature.forLayer({ ...layer, name: "other" }).sources()).toEqual([]);
		expect(feature.forLayer(layer).sources()).toEqual(["mail"]);
		feature.start();
		feature.start();
		expect(await runWake(args)).toBe(1);
		expect(console.log).toHaveBeenLastCalledWith("rejected: source declined signal");
		expect(errors).toHaveLength(1);
		expect(existsSync(invalid)).toBe(false);
		expect(await runWake(args)).toBe(1);
		expect(console.log).toHaveBeenLastCalledWith("rejected: source declined signal");
		expect(await runWake([id, "--source", "unknown", "--id", "two", "--text", "hello"])).toBe(1);
		expect(console.log).toHaveBeenLastCalledWith("rejected: unknown source");
		expect(JSON.parse(readFileSync(join(folder, "owner.json"), "utf8"))).toMatchObject({
			pid: process.pid,
			nonce: expect.any(String),
			ready: expect.any(String),
		});
	});
});
