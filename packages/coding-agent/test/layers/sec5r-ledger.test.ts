// Ledger paths and in-memory records use the same validated persistence boundary.
import { execFileSync } from "node:child_process";
import {
	appendFileSync,
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { Ledger, ledgerProcessStart } from "../../src/layers/ledger.ts";

/** A lock file in the folder's lock directory naming `owner` as the writer. */
function plantLock(dir: string, owner: { pid: number; started: string }): void {
	const locks = join(dir, ".ledger-locks");
	mkdirSync(locks, { mode: 0o700 });
	writeFileSync(
		join(locks, `${basename(dir)}-session.jsonl.lock`),
		JSON.stringify({ ...owner, instance: "other-writer" }),
		{ mode: 0o600 },
	);
}

describe("round 5 ledger lock ownership", () => {
	it.each([
		["refuses a live writer whose start time cannot be read", process.pid, undefined, true],
		[
			"takes over a live pid whose start time was read and differs",
			process.pid,
			"Thu Jan  1 00:00:00 1970 UTC",
			false,
		],
		["takes over a dead writer", 2147483647, undefined, false],
	])("%s", (_name, pid, now, refused) => {
		const dir = mkdtempSync(join(tmpdir(), "sec5r-ledger-"));
		const read = vi.spyOn(ledgerProcessStart, "read").mockImplementation((asked) => (asked === pid ? now : "self"));
		try {
			plantLock(dir, { pid, started: "Thu Jan  1 00:01:00 1970 UTC" });
			const open = () => new Ledger({ file: join(dir, "session.jsonl"), id: "session", session: "fixture" });
			if (refused) expect(open).toThrow(/already has a writer/);
			else expect(open).not.toThrow();
		} finally {
			read.mockRestore();
			rmSync(dir, { recursive: true, force: true });
		}
	});
});

describe("round 5 ledger folder and size boundary", () => {
	it("puts aside every ledger in a folder that was open to others, not only its own", () => {
		const dir = mkdtempSync(join(tmpdir(), "sec5r-ledger-"));
		try {
			const folder = join(dir, "ledger");
			new Ledger({ file: join(folder, "other.jsonl"), id: "other", session: "other-fixture" });
			chmodSync(folder, 0o777);
			new Ledger({ file: join(folder, "own.jsonl"), id: "own", session: "own-fixture" });
			expect(readdirSync(folder).some((name) => name.startsWith("other.jsonl.untrusted-"))).toBe(true);
			expect(existsSync(join(folder, "other.jsonl"))).toBe(false);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
	it("rejects a record with a huge array or a very long key name", () => {
		const ledger = new Ledger(undefined);
		const wide = { list: Array.from({ length: 300_000 }, () => 0) };
		const longKey = { ["k".repeat(70_000)]: 1 };
		for (const data of [wide, longKey])
			expect(() =>
				ledger.add({
					id: `job-${Object.keys(data)[0]!.length}`,
					kind: "job",
					layer: "worker",
					state: "running",
					title: "t",
					data,
				}),
			).toThrow(/invalid ledger value/);
	});
});

describe("round 5 ledger boundary", () => {
	it("refuses another module instance's live lock even with the same process id", () => {
		const dir = mkdtempSync(join(tmpdir(), "sec5r-ledger-"));
		try {
			const locks = join(dir, ".ledger-locks");
			mkdirSync(locks, { mode: 0o700 });
			writeFileSync(
				join(locks, `${basename(dir)}-session.jsonl.lock`),
				JSON.stringify({
					pid: process.pid,
					instance: "other-module",
					started: execFileSync("ps", ["-o", "lstart=", "-p", String(process.pid)], { encoding: "utf8" }).trim(),
				}),
				{ mode: 0o600 },
			);
			expect(() => new Ledger({ file: join(dir, "session.jsonl"), id: "session", session: "fixture" })).toThrow(
				/already has a writer/,
			);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
	it("opens append targets without waiting on a substituted FIFO", () => {
		const dir = mkdtempSync(join(tmpdir(), "sec5r-ledger-"));
		try {
			const file = join(dir, "session.jsonl");
			const ledger = new Ledger({ file, id: "session", session: "fixture" });
			rmSync(file);
			execFileSync("mkfifo", [file]);
			expect(() =>
				ledger.add({ id: "job", kind: "job", layer: "worker", state: "running", title: "work", data: {} }),
			).toThrow();
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
	it.each(["../outside", "nested/name", "..", "a\\b", ""])("encodes session id %s without escaping storage", (id) => {
		const dir = mkdtempSync(join(tmpdir(), "sec5r-ledger-"));
		try {
			const ledger = Ledger.forSession(join(dir, "ledger"), id, join(dir, "session.jsonl"));
			expect(ledger.sessionPath).toBeDefined();
			expect(ledger.problem).toBeUndefined();
			expect(readdirSync(join(dir, "ledger")).filter((name) => name.endsWith(".jsonl"))).toHaveLength(1);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
	it("keeps validated JSON data rather than the caller's mutable object", () => {
		const ledger = new Ledger(undefined);
		const data = { text: "saved" };
		ledger.add({ id: "job", kind: "job", layer: "worker", state: "completed", title: "work", data });
		data.text = "changed";
		expect(ledger.get("job")?.data).toEqual({ text: "saved" });
	});
	it("rejects wide payloads as invalid values rather than overflowing call arguments", () => {
		const ledger = new Ledger(undefined);
		const data = Object.fromEntries(Array.from({ length: 270_000 }, (_, index) => [String(index), 0]));
		expect(() =>
			ledger.add({ id: "wide", kind: "job", layer: "worker", state: "running", title: "wide", data }),
		).toThrow(/invalid ledger value/);
	});
	it.each(["../escape", ".", "..", "line\nbreak", "nul\0value"])("rejects path-like record id %s", (id) => {
		const ledger = new Ledger(undefined);
		expect(() => ledger.add({ id, kind: "job", layer: "worker", state: "running", title: "work", data: {} })).toThrow(
			/invalid ledger value/,
		);
	});
	it("retains at most four malformed ledger archives", () => {
		const dir = mkdtempSync(join(tmpdir(), "sec5r-ledger-"));
		try {
			const file = join(dir, "ledger.jsonl");
			const storage = { file, id: "session", session: "fixture" };
			new Ledger(storage);
			for (let index = 0; index < 7; index++) {
				appendFileSync(file, "{broken\n");
				new Ledger(storage);
			}
			expect(readdirSync(dir).filter((name) => name.includes(".invalid-"))).toHaveLength(4);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
