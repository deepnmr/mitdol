import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { Ledger } from "../../src/layers/ledger.ts";

describe("ledger disk trust boundary", () => {
	it("drops invalid replay records with a diagnostic", () => {
		const folder = mkdtempSync(join(tmpdir(), "sec2-ledger-"));
		try {
			const file = join(folder, "ledger.jsonl");
			writeFileSync(
				file,
				`${JSON.stringify({ op: "bind", session: "fixture", id: "test" })}\n${JSON.stringify({ op: "put", record: { kind: "job", state: "completed", data: { text: "injected" } } })}\n`,
				// The user's own private file: its content is read, and each line is still checked.
				{ mode: 0o600 },
			);
			const diagnostic = vi.spyOn(console, "warn").mockImplementation(() => {});
			expect(new Ledger({ file, id: "test", session: "fixture" }).list()).toEqual([]);
			expect(diagnostic).toHaveBeenCalled();
			expect(readFileSync(file, "utf8")).toBe(`${JSON.stringify({ op: "bind", session: "fixture", id: "test" })}\n`);
		} finally {
			rmSync(folder, { recursive: true, force: true });
		}
	});
	it("starts a private ledger when the stored one was open to others", () => {
		if (process.platform === "win32") return;
		const folder = mkdtempSync(join(tmpdir(), "sec2-ledger-"));
		try {
			const file = join(folder, "ledger.jsonl");
			writeFileSync(file, "", { mode: 0o644 });
			chmodSync(folder, 0o755);
			const ledger = new Ledger({ file, id: "test", session: "fixture" });
			// The open file is not taken over (sec3-ledger-trust.test.ts); what is written from now on is private.
			expect(ledger.problem).toContain("not taken over");
			ledger.add({ id: "a", kind: "job", layer: "test", title: "t", state: "running", data: {} });
			expect(statSync(file).mode & 0o777).toBe(0o600);
			expect(statSync(folder).mode & 0o777).toBe(0o700);
		} finally {
			rmSync(folder, { recursive: true, force: true });
		}
	});
});
