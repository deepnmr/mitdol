import { execFile } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/compat";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ENV_AGENT_DIR } from "../../src/config.ts";
import { createWakeFeature, wakeInboxDir } from "../../src/layers/wake.ts";
import { createWakeHost, layer, untilEvent } from "./support/wake-host.ts";

describe("durable outside wake", () => {
	const cleanups: (() => Promise<void>)[] = [];
	afterEach(async () => {
		while (cleanups.length) await cleanups.pop()?.();
		vi.restoreAllMocks();
		vi.unstubAllEnvs();
	});
	async function setup() {
		const test = await createWakeHost();
		cleanups.push(() => test.dispose());
		vi.stubEnv(ENV_AGENT_DIR, test.dir);
		const output: string[] = [];
		const feature = createWakeFeature(test.host);
		cleanups.push(() => feature.dispose());
		const id = test.runtime.session.sessionId;
		const send = (source: string, signalId: string, text = "hello") =>
			new Promise<number>((resolve) => {
				execFile(
					process.execPath,
					[
						fileURLToPath(new URL("./support/wake-cli-fixture.ts", import.meta.url)),
						id,
						"--source",
						source,
						"--id",
						signalId,
						"--text",
						text,
					],
					{ env: { ...process.env, [ENV_AGENT_DIR]: test.dir }, timeout: 8000 },
					(error, stdout) => {
						if (stdout.trim()) output.push(stdout.trim());
						resolve(error ? 1 : 0);
					},
				);
			});
		return { ...test, feature, id, send, output };
	}
	it("accepts idle signals within two seconds, starts a real turn, rejects unknown sources and deduplicates", async () => {
		const test = await setup();
		const received: string[] = [];
		test.feature.forLayer(layer).registerSource("mail", (signal) => {
			received.push(signal.text);
		});
		test.feature.start();
		const started = Date.now();
		const receipt = await test.send("mail", "one");
		expect(
			receipt,
			JSON.stringify({
				errors: test.errors.map(String),
				files: readdirSync(wakeInboxDir(test.dir, test.id)),
				received,
			}),
		).toBe(0);
		await untilEvent(test.events, "state", () =>
			test.runtime.session.isStreaming || test.messages.length > 0 ? true : undefined,
		);
		expect(Date.now() - started).toBeLessThan(2000);
		expect(received).toEqual(["hello"]);
		expect(await test.send("mail", "one")).toBe(0);
		expect(await test.send("mail", "one")).toBe(0);
		expect(received).toHaveLength(1);
		expect(test.output).toEqual(["accepted", "duplicate", "duplicate"]);
		expect(await test.send("unknown", "two")).toBe(1);
		expect(test.output.at(-1)).toBe("rejected: unknown source");
		expect(statSync(wakeInboxDir(test.dir, test.id)).mode & 0o777).toBe(0o700);
	});
	it("queues without an owner and delivers once on resume, preserving order", async () => {
		const test = await setup();
		test.feature.start();
		await test.feature.dispose();
		expect(await test.send("mail", "first", "first")).toBe(0);
		expect(await test.send("mail", "second", "second")).toBe(0);
		expect(test.output).toEqual(["queued", "queued"]);
		const received: string[] = [];
		test.feature.forLayer(layer).registerSource("mail", (signal) => {
			received.push(signal.text);
			test.events.emit("inbox");
			return signal.text;
		});
		const folder = wakeInboxDir(test.dir, test.id);
		test.feature.start();
		await untilEvent(test.events, "inbox", () => (received.length === 2 ? true : undefined));
		expect(received).toEqual(["first", "second"]);
		await test.feature.dispose();
		test.reloadLedger();
		test.feature.start();
		expect(readdirSync(folder).filter((name) => name.endsWith(".signal"))).toHaveLength(0);
		expect(readFileSync(join(folder, "owner.json"), "utf8")).toContain(String(process.pid));
		expect(await test.send("mail", "second", "second")).toBe(0);
		expect(test.output.at(-1)).toBe("duplicate");
		expect(received).toEqual(["first", "second"]);
	});
	it("delivers accepted signals in order and rejects a failed handler", async () => {
		const test = await setup();
		let release!: () => void;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		cleanups.push(async () => {
			release();
		});
		test.faux.setResponses([
			async () => {
				await gate;
				return fauxAssistantMessage("first");
			},
			fauxAssistantMessage("steered"),
		]);
		const turn = test.runtime.session.prompt("keep running");
		await untilEvent(test.events, "state", () => (test.runtime.session.isStreaming ? true : undefined));
		const received: string[] = [];
		test.feature.forLayer(layer).registerSource("mail", (signal) => {
			received.push(signal.text);
			if (signal.text === "4") throw new Error("handler failure");
		});
		test.feature.start();
		for (let index = 0; index < 5; index++)
			expect(await test.send("mail", String(index), String(index))).toBe(index === 4 ? 1 : 0);
		expect(received).toEqual(["0", "1", "2", "3", "4"]);
		release();
		await turn;
		await test.runtime.session.waitForIdle();
		expect(test.messages.map((message) => message.content)).toEqual(["0", "1", "2", "3"]);
		expect(test.errors).toHaveLength(1);
	});
	it("rejects crafted identifiers and conflicting sources", async () => {
		const test = await setup();
		for (const value of ["../escape", "a/b", "a\\b", "", "x".repeat(129)])
			expect(await test.send("mail", value)).toBe(1);
		expect(await test.send("mail", "large", "x".repeat(65537))).toBe(1);
		test.feature.forLayer(layer).registerSource("mail", () => null);
		expect(() => test.feature.forLayer({ ...layer, name: "other" }).registerSource("mail", () => null)).toThrow(
			"already registered",
		);
	});
});
