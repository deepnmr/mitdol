// Round-three ledger persistence regressions.
import { chmodSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LayerError } from "../../src/layers/errors.ts";
import { Ledger, processIsAlive } from "../../src/layers/ledger.ts";

describe("sec3c ledger", () => {
	const dirs: string[] = [];
	afterEach(() => {
		for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
		vi.restoreAllMocks();
	});
	function path() {
		const dir = mkdtempSync(join(tmpdir(), "sec3c-ledger-"));
		dirs.push(dir);
		return join(dir, "ledger");
	}
	const job = { id: "job", kind: "job" as const, layer: "test-layer", title: "job", state: "running", data: {} };
	it("validates writes before changing memory or disk", () => {
		const file = path();
		const ledger = new Ledger({ file, id: "test", session: "fixture" });
		ledger.add(job);
		const before = readFileSync(file, "utf8");
		expect(() => ledger.update("job", { title: "x".repeat(4097) })).toThrow(LayerError);
		expect(() => ledger.claim("x".repeat(513))).toThrow(LayerError);
		expect(ledger.get("job")?.title).toBe("job");
		expect(readFileSync(file, "utf8")).toBe(before);
		expect(new Ledger({ file, id: "test", session: "fixture" }).get("job")).toEqual(ledger.get("job"));
	});
	it("puts a symbolic ledger aside without touching its target", () => {
		const file = path();
		const target = `${file}.target`;
		writeFileSync(target, "secret", { mode: 0o644 });
		symlinkSync(target, file);
		const ledger = new Ledger({ file, id: "test", session: "fixture" });
		expect(ledger.problem).toContain("not taken over");
		expect(readFileSync(target, "utf8")).toBe("secret");
	});
	it("rejects unsafe pids before probing the operating system", () => {
		const kill = vi.spyOn(process, "kill");
		for (const pid of [0, -1, NaN, 1.5]) expect(processIsAlive(pid)).toBe(false);
		expect(kill).not.toHaveBeenCalled();
		const ledger = new Ledger(undefined);
		expect(() =>
			ledger.add({
				...job,
				kind: "session",
				state: "working",
				data: { name: "s", cwd: "/tmp", pid: -1, history: [] },
			}),
		).toThrow(LayerError);
	});
	it("interrupts old process instances even when their pid is reused", () => {
		const file = path();
		const ledger = new Ledger({ file, id: "test", session: "fixture" });
		const row = ledger.add(job);
		writeFileSync(
			file,
			`${JSON.stringify({ op: "bind", session: "fixture", id: "test" })}\n${JSON.stringify({ op: "put", record: { ...row, instance: "old", pid: process.pid } })}\n`,
			{
				mode: 0o600,
			},
		);
		chmodSync(file, 0o600);
		expect(new Ledger({ file, id: "test", session: "fixture" }).markInterrupted(() => true)).toHaveLength(1);
	});
	it("compacts to the newest 256 signal records and keeps delivery tickets", () => {
		const file = path();
		const ledger = new Ledger({ file, id: "test", session: "fixture" });
		ledger.claim("forever");
		for (let i = 0; i < 260; i++)
			ledger.add({
				id: `signal:${i}`,
				kind: "signal",
				layer: "test-layer",
				state: "accepted",
				title: "mail",
				data: { id: String(i), source: "mail", text: "hello", receivedAt: new Date().toISOString() },
			});
		const resumed = new Ledger({ file, id: "test", session: "fixture" });
		expect(resumed.list("signal")).toHaveLength(256);
		expect(resumed.get("signal:0")).toBeUndefined();
		expect(resumed.claim("forever")).toBe(false);
		expect(
			readFileSync(file, "utf8")
				.trim()
				.split("\n")
				.every((line) => JSON.parse(line)),
		).toBe(true);
	});
	it("preserves corrupt originals and closes earlier running rows instead of resurrecting them", () => {
		const file = path();
		const ledger = new Ledger({ file, id: "test", session: "fixture" });
		const row = ledger.add(job);
		writeFileSync(
			file,
			`${JSON.stringify({ op: "bind", session: "fixture", id: "test" })}\n${JSON.stringify({ op: "put", record: row })}\n${JSON.stringify({ op: "put", record: { ...row, title: "x".repeat(5000) } })}\n`,
			{ mode: 0o600 },
		);
		vi.spyOn(console, "warn").mockImplementation(() => {});
		expect(new Ledger({ file, id: "test", session: "fixture" }).get("job")?.state).toBe("failed");
	});
});
