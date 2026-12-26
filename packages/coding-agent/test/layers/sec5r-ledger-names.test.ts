// Session identities have safe, case-independent file names without changing existing UUID ledger names.
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Ledger } from "../../src/layers/ledger.ts";

describe("ledger session identity encoding", () => {
	it("persists arbitrary ids, keeps case variants distinct and supports very long ids", () => {
		const dir = realpathSync(mkdtempSync(join(tmpdir(), "sec5r-ledger-name-")));
		try {
			const folder = join(dir, "ledger");
			const session = join(dir, "session.jsonl");
			const ids = ["Abc", "abc", "../a/b", "", "x".repeat(10_000)];
			for (const id of ids) {
				const ledger = Ledger.forSession(folder, id, session);
				expect(ledger.sessionPath).toBe(session);
				ledger.claim(`ticket:${ids.indexOf(id)}`);
			}
			const names = readdirSync(folder).filter((name) => name.endsWith(".jsonl"));
			expect(new Set(names.map((name) => name.toLowerCase())).size).toBe(ids.length);
			expect(names.every((name) => Buffer.byteLength(name) <= 255)).toBe(true);
			for (const id of ids)
				expect(Ledger.forSession(folder, id, session).claimed(`ticket:${ids.indexOf(id)}`)).toBe(true);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
	it("opens the existing name of an ordinary lower-case UUID", () => {
		const dir = realpathSync(mkdtempSync(join(tmpdir(), "sec5r-ledger-name-")));
		try {
			const folder = join(dir, "ledger");
			const session = join(dir, "session.jsonl");
			const id = "0194aafa-1234-7000-9000-0123456789ab";
			const suffix = createHash("sha256").update(session).digest("hex").slice(0, 16);
			const existing = new Ledger({ file: join(folder, `${id}.${suffix}.jsonl`), id, session });
			existing.claim("saved");
			expect(Ledger.forSession(folder, id, session).claimed("saved")).toBe(true);
			expect(readdirSync(folder).filter((name) => name.endsWith(".jsonl"))).toEqual([`${id}.${suffix}.jsonl`]);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
