// vitest: isolated (secret registrations are process-wide)
// A credential that becomes known late leaves the ledger file with the next write, or when the session ends.
import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { Ledger } from "../../src/layers/ledger.ts";
import { registerSecret } from "../../src/layers/secrets.ts";

let dir: string;
beforeEach(() => {
	dir = realpathSync(mkdtempSync(join(tmpdir(), "sec8-ledger-")));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const open = () => Ledger.forSession(join(dir, "ledger"), "same", join(dir, "session.jsonl"), "host");
const disk = () => readFileSync(join(dir, "ledger", readdirSync(join(dir, "ledger"))[0]), "utf8");

function storeResult(ledger: Ledger, text: string): void {
	ledger.add({ id: "job-1", kind: "job", layer: "demo", state: "completed", title: "work", data: { text } });
	ledger.claim("job:job-1:delivering");
	ledger.claim("job:job-1");
}

it("220-1 masks a late registered value with the next write and keeps the live result", () => {
	const ledger = open();
	const value = "inert-late-value-next-write";
	storeResult(ledger, value);
	expect(disk()).toContain(value);
	registerSecret(value);
	ledger.claim("unrelated");
	expect(disk()).not.toContain(value);
	expect(ledger.get("job-1")?.data).toEqual({ text: value });
	ledger.close();
});

it("220-1 masks a late registered value when a quiet session ends, and keeps every delivery ticket", () => {
	const ledger = open();
	const value = "inert-late-value-at-close";
	storeResult(ledger, value);
	registerSecret(value);
	ledger.close();
	expect(disk()).not.toContain(value);
	const next = open();
	expect(next.problem).toBeUndefined();
	expect(next.claimed("job:job-1")).toBe(true);
	expect(next.claimed("job:job-1:delivering")).toBe(true);
	expect(next.get("job-1")?.data).toEqual({ text: "[redacted]" });
	next.close();
});

it("220-1 releases the ledger even when the last masking cannot be written", () => {
	const ledger = open();
	const value = "inert-late-value-unwritable";
	storeResult(ledger, value);
	registerSecret(value);
	rmSync(join(dir, "ledger"), { recursive: true });
	expect(() => ledger.close()).toThrow(/ENOENT/);
	const next = open();
	expect(next.sessionPath).toBeDefined();
	next.close();
});
