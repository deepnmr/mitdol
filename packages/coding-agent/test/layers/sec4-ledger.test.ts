import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { describe, expect, it } from "vitest";
import { Ledger } from "../../src/layers/ledger.ts";

describe("ledger lock recovery", () => {
	it("recovers an empty lock without trusting partial JSON", () => {
		const dir = mkdtempSync(join(tmpdir(), "sec4-ledger-"));
		try {
			const file = join(dir, "session.jsonl");
			const locks = join(dir, ".ledger-locks");
			mkdirSync(locks, { mode: 0o700 });
			const lock = join(locks, `${basename(dir)}-session.jsonl.lock`);
			writeFileSync(lock, "", { mode: 0o600 });
			expect(() => new Ledger({ file, id: "test", session: "fixture" })).not.toThrow();
			expect(JSON.parse(readFileSync(lock, "utf8"))).toMatchObject({
				pid: process.pid,
				started: expect.any(String),
			});
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
