// Exercise the command watch through failure paths instead of only testing its matcher.
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";

import { afterEach, expect, it, vi } from "vitest";
import { createWatchFeature } from "../../src/layers/watch.ts";
import { fixture, layer } from "./support/sec3c-host.ts";

const state = vi.hoisted(() => ({
	spawn: vi.fn(),
	fatal: undefined as ((error: Error) => void) | undefined,
	dispose: vi.fn(),
}));
vi.mock("node:child_process", async (importOriginal) => ({ ...(await importOriginal<object>()), spawn: state.spawn }));
vi.mock("../../src/layers/watch-matcher.ts", () => ({
	createWatchMatcher: (_pattern: string, _match: unknown, _problem: unknown, fatal: (error: Error) => void) => {
		state.fatal = fatal;
		return { dispose: state.dispose, drain: () => Promise.resolve() };
	},
}));
afterEach(() => {
	vi.restoreAllMocks();
	state.dispose.mockClear();
});
function setup() {
	const f = fixture();
	const feature = createWatchFeature(f.host);
	const child = Object.assign(new EventEmitter(), {
		stdout: new PassThrough(),
		stderr: new PassThrough(),
		pid: 2147483647,
		exitCode: 0,
		signalCode: null,
	});
	state.spawn.mockReturnValue(child);
	const start = () =>
		feature.forLayer(layer).command({ title: "control", command: process.execPath, cwd: f.dir, pattern: "ok" });
	return { f, feature, child, start };
}
it("200-1 joins the group after leader exit but before close on worker failure", async () => {
	const { f, feature, child, start } = setup();
	const kill = vi.spyOn(process, "kill").mockImplementation((_pid, signal) => {
		if (signal === 0) throw Object.assign(Error("gone"), { code: "ESRCH" });
		return true;
	});
	try {
		start();
		state.fatal?.(Error("failure"));
		let done = false;
		const disposed = feature.dispose().then(() => {
			done = true;
		});
		await new Promise<void>((resolve) => setImmediate(resolve));
		expect(kill).toHaveBeenCalledWith(-child.pid, "SIGKILL");
		expect(done).toBe(false);
		child.emit("close", 0);
		await disposed;
		expect(kill).toHaveBeenCalledWith(-child.pid, 0);
	} finally {
		child.emit("close", 0);
		await feature.dispose();
		f.cleanup();
	}
});
it("201-2 catches a failed close update and releases the stop handle", async () => {
	const { f, feature, child, start } = setup();
	try {
		start();
		vi.spyOn(f.ledger, "update").mockImplementation(() => {
			throw Error("disk failure");
		});
		const close = child.rawListeners("close")[0];
		await close.call(child, 0);
		expect(f.report).toHaveBeenCalledTimes(1);
		expect(state.dispose).toHaveBeenCalled();
		const kill = vi.spyOn(process, "kill");
		await feature.dispose();
		expect(kill.mock.calls.filter(([pid]) => pid === -child.pid)).toEqual([]);
	} finally {
		child.emit("close", 0);
		await feature.dispose();
		f.cleanup();
	}
});
