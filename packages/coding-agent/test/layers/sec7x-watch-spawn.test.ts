// A synchronous spawn failure must also join the real matcher worker.
import { once } from "node:events";
import { Worker } from "node:worker_threads";
import { expect, it, vi } from "vitest";
import { createWatchFeature } from "../../src/layers/watch.ts";
import { fixture, layer } from "./support/sec3c-host.ts";

it("200-2 releases the matcher after E2BIG", async () => {
	const test = fixture();
	vi.spyOn(test.ledger, "add").mockImplementation((record) => ({
		...record,
		pid: process.pid,
		createdAt: "",
		updatedAt: "",
	}));
	const feature = createWatchFeature(test.host);
	let worker: Worker | undefined;
	let exit: Promise<unknown> | undefined;
	const on = Worker.prototype.on;
	const spy = vi.spyOn(Worker.prototype, "on").mockImplementation(function (this: Worker, event, listener) {
		if (!worker && event === "message") {
			worker = this;
			exit = once(this, "exit", { signal: AbortSignal.timeout(3000) });
		}
		return on.call(this, event, listener);
	});
	try {
		expect(() =>
			feature.forLayer(layer).command({
				title: "huge",
				cwd: test.dir,
				command: process.execPath,
				args: Array(256).fill("x".repeat(65536)),
				pattern: "ok",
			}),
		).toThrow();
		await feature.dispose();
		expect(worker).toBeDefined();
		await exit;
	} finally {
		spy.mockRestore();
		await worker?.terminate();
		await feature.dispose();
		test.cleanup();
	}
});
