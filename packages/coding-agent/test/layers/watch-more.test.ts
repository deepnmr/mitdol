// Watch failures and restarts are visible through the session and durable ledger.

import { unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createWatchFeature } from "../../src/layers/watch.ts";
import { createWakeHost, layer, untilEvent } from "./support/wake-host.ts";

describe("watch failure and restart", () => {
	const cleanups: (() => Promise<void>)[] = [];
	afterEach(async () => {
		while (cleanups.length) await cleanups.pop()!();
	});
	async function setup() {
		const test = await createWakeHost();
		cleanups.push(() => test.dispose());
		const feature = createWatchFeature(test.host);
		cleanups.push(() => feature.dispose());
		return { ...test, feature, api: feature.forLayer(layer) };
	}
	it("reports a signal-terminated command using the failure exit code", async () => {
		const test = await setup();
		test.api.command({
			title: "signal",
			command: process.execPath,
			args: ["-e", "process.kill(process.pid, 'SIGTERM')"],
			pattern: "unused",
		});
		await untilEvent(test.events, "state", () => (test.messages.length ? true : undefined));
		expect(test.messages[0]?.content).toBe("signal: exited with code 1");
	});
	it("reports a command which cannot start and permits stopping twice", async () => {
		const test = await setup();
		const handle = test.api.command({
			title: "missing",
			command: join(test.dir, "no-such-command"),
			pattern: "unused",
		});
		await untilEvent(test.events, "state", () => (test.messages.length ? true : undefined));
		expect(test.messages.map((message) => message.content)).toEqual([expect.stringContaining("ENOENT")]);
		expect(test.host.ledger().get(handle.id)?.state).toBe("stopped");
		handle.stop();
		handle.stop();
		expect(test.api.list()).toEqual([]);
	});
	it("does not duplicate a running watcher on repeated start and filters ownership", async () => {
		const test = await setup();
		const path = join(test.dir, "watched");
		const handle = test.api.file({ title: "create", path, event: "create" });
		expect(test.api.list()).toEqual([{ id: handle.id, title: "create", kind: "file" }]);
		expect(test.feature.forLayer({ ...layer, name: "other" }).list()).toEqual([]);
		test.feature.start();
		test.feature.start();
		writeFileSync(path, "created");
		await untilEvent(test.events, "state", () => (test.messages.length === 1 ? true : undefined));
		expect(test.host.ledger().get(handle.id)?.state).toBe("fired");
		test.feature.start();
	});
	it("wakes a modify watch when a previously present file is removed", async () => {
		const test = await setup();
		const path = join(test.dir, "removed");
		writeFileSync(path, "before");
		test.api.file({ title: "removed", path, event: "modify" });
		unlinkSync(path);
		await untilEvent(test.events, "state", () => (test.messages.length ? true : undefined));
		expect(test.messages[0]?.content).toBe(`removed: modify: ${path}`);
	});
	it("detects creation for a modify watch whose initial file is absent", async () => {
		const test = await setup();
		const path = join(test.dir, "initially-absent");
		test.api.file({ title: "modify", path, event: "modify" });
		writeFileSync(path, "new");
		await untilEvent(test.events, "state", () => (test.messages.length ? true : undefined));
		expect(test.messages[0]?.content).toBe(`modify: modify: ${path}`);
	});
	it("stops a failed spawn before it has a process id", async () => {
		const test = await setup();
		const handle = test.api.command({ title: "missing", command: join(test.dir, "absent"), pattern: "unused" });
		handle.stop();
		await test.feature.dispose();
		expect(test.messages).toEqual([]);
		expect(test.host.ledger().get(handle.id)?.state).toBe("stopped");
	});
});
