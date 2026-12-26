// Keep a stream paused until every line already admitted from its chunk has queue space.
// vitest: isolated (command process and matcher admission are controlled)
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";

const controlled = vi.hoisted(() => ({
	child: undefined as
		| (EventEmitter & {
				stdout: PassThrough;
				stderr: PassThrough;
				exitCode: number | null;
				signalCode: string | null;
		  })
		| undefined,
	admissions: [] as (() => void)[],
	stopped: undefined as ((error: Error) => void) | undefined,
}));
vi.mock("node:child_process", () => ({ spawn: () => controlled.child }));
vi.mock("../../src/layers/watch-matcher.ts", () => ({
	createWatchMatcher: (_pattern: string, _matched: unknown, _problem: unknown, stopped: (error: Error) => void) => {
		controlled.stopped = stopped;
		return {
			match: () => new Promise<void>((resolve) => controlled.admissions.push(resolve)),
			drain: () => Promise.resolve(),
			dispose: () => {},
		};
	},
}));

import { createWatchFeature } from "../../src/layers/watch.ts";
import { fixture, layer } from "./support/sec3c-host.ts";

describe("round 6 command stream admission", () => {
	it("does not signal a group after close when the worker fails", async () => {
		const test = fixture();
		const child = Object.assign(new EventEmitter(), {
			stdout: new PassThrough(),
			stderr: new PassThrough(),
			exitCode: null as number | null,
			signalCode: null as string | null,
			pid: 2147483647,
		});
		controlled.child = child;
		const feature = createWatchFeature(test.host);
		const kill = vi.spyOn(process, "kill").mockImplementation(() => true);
		try {
			feature
				.forLayer(layer)
				.command({ title: "reaped", command: process.execPath, cwd: test.dir, pattern: "READY" });
			child.exitCode = 0;
			child.emit("close", 0);
			controlled.stopped?.(new Error("worker failed"));
			expect(kill).not.toHaveBeenCalled();
		} finally {
			await feature.dispose();
			kill.mockRestore();
			test.cleanup();
		}
	});
	it("resumes only after the last pending admission resolves", async () => {
		const test = fixture();
		const child = Object.assign(new EventEmitter(), {
			stdout: new PassThrough(),
			stderr: new PassThrough(),
			exitCode: null,
			signalCode: null,
		});
		controlled.child = child;
		controlled.admissions = [];
		const feature = createWatchFeature(test.host);
		try {
			feature
				.forLayer(layer)
				.command({ title: "burst", command: process.execPath, cwd: test.dir, pattern: "READY" });
			child.stdout.emit("data", Buffer.from("first\nsecond\n"));
			expect(child.stdout.isPaused()).toBe(true);
			controlled.admissions[0]();
			await Promise.resolve();
			await Promise.resolve();
			await Promise.resolve();
			expect(child.stdout.isPaused()).toBe(true);
			controlled.admissions[1]();
			await Promise.resolve();
			await Promise.resolve();
			await Promise.resolve();
			expect(child.stdout.isPaused()).toBe(false);
			child.emit("close", 0);
			await Promise.resolve();
		} finally {
			await feature.dispose();
			test.cleanup();
		}
	});
});
