// Invalid persisted signal updates must never resurrect an earlier accepted signal.
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { Ledger, ledgerProcessStart } from "../../src/layers/ledger.ts";

describe("round 6 ledger replay", () => {
	it("reads a stable process identity independently of PATH and locale", () => {
		const before = ledgerProcessStart.read(process.pid);
		try {
			vi.stubEnv("PATH", "");
			vi.stubEnv("TZ", "Pacific/Honolulu");
			vi.stubEnv("LC_ALL", "C");
			expect(before).toBeTypeOf("string");
			expect(ledgerProcessStart.read(process.pid)).toBe(before);
		} finally {
			vi.unstubAllEnvs();
		}
	});
	it("drops a signal whose later update is invalid", () => {
		const dir = mkdtempSync(join(tmpdir(), "sec6c-ledger-"));
		try {
			const storage = { file: join(dir, "state.jsonl"), id: "test", session: "fixture" };
			const ledger = new Ledger(storage);
			const row = ledger.add({
				id: "signal",
				kind: "signal",
				layer: "sample",
				state: "accepted",
				title: "signal",
				data: { id: "signal", source: "test", text: "hello", receivedAt: new Date().toISOString() },
			});
			appendFileSync(storage.file, `${JSON.stringify({ op: "put", record: { ...row, state: "invalid" } })}\n`);
			expect(new Ledger(storage).get(row.id)).toBeUndefined();
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
	it("uses memory when the ledger folder is a regular file", () => {
		const dir = mkdtempSync(join(tmpdir(), "sec6c-ledger-"));
		try {
			const folder = join(dir, "ledger");
			writeFileSync(folder, "not a directory");
			const ledger = new Ledger({ file: join(folder, "state.jsonl"), id: "test", session: "fixture" });
			expect(ledger.problem).toMatch(/folder/);
			expect(ledger.sessionPath).toBeUndefined();
			expect(ledger.claim("memory")).toBe(true);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
