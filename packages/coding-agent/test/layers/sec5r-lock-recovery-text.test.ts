// Interrupted lock recovery errors name the exact path and when removing it is safe.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { describe, expect, it } from "vitest";
import { Ledger } from "../../src/layers/ledger.ts";
import { withReleaseLock } from "../../src/layers/release/install.ts";

describe("stale lock recovery instructions", () => {
	it("recovers despite an interrupted legacy ledger takeover", () => {
		const dir = mkdtempSync(join(tmpdir(), "sec5r-lock-text-"));
		try {
			const locks = join(dir, ".ledger-locks");
			mkdirSync(locks, { mode: 0o700 });
			const lock = join(locks, `${basename(dir)}-session.jsonl.lock`);
			writeFileSync(lock, JSON.stringify({ pid: 2147483647, instance: "gone", started: "recorded start" }), {
				mode: 0o600,
			});
			mkdirSync(`${lock}.takeover`);
			const ledger = new Ledger({ file: join(dir, "session.jsonl"), id: "session", session: "fixture" });
			expect(ledger.sessionPath).toBe("fixture");
			expect(ledger.claim("recovered")).toBe(true);
			ledger.close();
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
	it("names the install lock and its owner's process-start identity", () => {
		const dir = mkdtempSync(join(tmpdir(), "sec5r-lock-text-"));
		try {
			const lock = join(dir, "update.lock");
			mkdirSync(lock);
			const started = "Thu Jan  1 00:00:00 1970";
			writeFileSync(join(lock, "owner.json"), JSON.stringify({ pid: 2147483647, started }));
			expect(() => withReleaseLock(dir, () => {})).toThrow(lock);
			try {
				withReleaseLock(dir, () => {});
			} catch (error) {
				expect(String(error)).toContain("2147483647");
				expect(String(error)).toContain(started);
				expect(String(error)).toContain("only after");
			}
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
