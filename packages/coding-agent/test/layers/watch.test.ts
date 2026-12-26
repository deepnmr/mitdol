import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { processIsAlive } from "../../src/layers/ledger.ts";
import { createWatchFeature } from "../../src/layers/watch.ts";
import { readySignal } from "./support/ready-signal.ts";
import { createWakeHost, layer, untilEvent } from "./support/wake-host.ts";

describe("standing watches", () => {
	const cleanups: (() => Promise<void>)[] = [];
	afterEach(async () => {
		while (cleanups.length) await cleanups.pop()?.();
	});
	async function setup() {
		const test = await createWakeHost();
		cleanups.push(() => test.dispose());
		const feature = createWatchFeature(test.host);
		cleanups.push(() => feature.dispose());
		return { ...test, feature, api: feature.forLayer(layer) };
	}
	it("wakes on matching command output and exit", async () => {
		const test = await setup();
		test.api.command({
			title: "build",
			command: process.execPath,
			args: ["-e", "console.log('skip');console.error('READY')"],
			pattern: "READY",
		});
		await untilEvent(test.events, "state", () => (test.messages.length >= 2 ? true : undefined));
		expect(test.messages.map((message) => message.content)).toEqual(["build: READY", "build: exited with code 0"]);
	});
	it("stops a whole command process group and emits nothing after stop", async () => {
		const test = await setup();
		const ready = await readySignal();
		const code =
			"const {spawn}=require('node:child_process');const c=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'});c.once('spawn',()=>require('node:net').connect(Number(process.argv[1]),'127.0.0.1').end(JSON.stringify([process.pid,c.pid])));setInterval(()=>console.log('MATCH'),1000)";
		const handle = test.api.command({
			title: "tree",
			command: process.execPath,
			args: ["-e", code, String(ready.port)],
			pattern: "MATCH",
		});
		try {
			const pids = JSON.parse(await ready.received) as number[];
			handle.stop();
			await test.feature.dispose();
			expect(pids.every((pid) => !processIsAlive(pid))).toBe(true);
			expect(() => process.kill(-pids[0], 0)).toThrow();
			expect(test.messages).toHaveLength(0);
		} finally {
			await ready.dispose();
		}
	});
	it("fires create and modify once, ignores preexisting create, and resumes running watches", async () => {
		const test = await setup();
		const created = join(test.dir, "created");
		const changed = join(test.dir, "changed");
		writeFileSync(changed, "before");
		test.api.file({ title: "create", path: created, event: "create" });
		test.api.file({ title: "modify", path: changed, event: "modify" });
		test.api.file({ title: "existing", path: changed, event: "create" });
		await test.feature.dispose();
		test.reloadLedger();
		const resumed = createWatchFeature(test.host);
		cleanups.push(() => resumed.dispose());
		resumed.start();
		writeFileSync(created, "new");
		writeFileSync(changed, "after");
		try {
			await untilEvent(test.events, "state", () => (test.messages.length >= 2 ? true : undefined));
		} catch (error) {
			throw new Error(
				JSON.stringify({
					ledger: test.host.ledger().list("watch"),
					messages: test.messages,
					errors: test.errors.map(String),
				}),
				{ cause: error },
			);
		}
		expect(test.messages.map((message) => String(message.content).split(":")[0]).sort()).toEqual([
			"create",
			"modify",
		]);
		expect(
			test.host
				.ledger()
				.list("watch")
				.filter((row) => row.state === "fired"),
		).toHaveLength(2);
	});
	it("validates patterns and parent directories at registration", async () => {
		const test = await setup();
		expect(() => test.api.command({ title: "bad", command: "false", pattern: "[" })).toThrow();
		expect(() => test.api.file({ title: "bad", path: join(test.dir, "missing", "file"), event: "create" })).toThrow();
	});
});
