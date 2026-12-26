// Lock compatibility, ownership identity and private folder repair.
import * as fs from "node:fs";

vi.mock("node:fs", async (original) => {
	const actual = await original<typeof fs>();
	return { ...actual, lstatSync: vi.fn(actual.lstatSync), unlinkSync: vi.fn(actual.unlinkSync) };
});

import {
	appendFileSync,
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	renameSync,
	rmSync,
	statSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { Ledger, ledgerProcessStart } from "../../src/layers/ledger.ts";

const dirs: string[] = [];
const statOriginal = vi.mocked(fs.lstatSync).getMockImplementation()!;
const unlinkOriginal = vi.mocked(fs.unlinkSync).getMockImplementation()!;
afterEach(() => {
	vi.mocked(fs.lstatSync).mockImplementation(statOriginal);
	vi.mocked(fs.unlinkSync).mockImplementation(unlinkOriginal);
});
afterEach(() => {
	vi.restoreAllMocks();
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
function fixture() {
	const dir = mkdtempSync(join(tmpdir(), "ledger-test-"));
	dirs.push(dir);
	const locks = join(dir, ".ledger-locks");
	mkdirSync(locks, { mode: 0o700 });
	const file = join(dir, "one.jsonl");
	const lock = join(locks, `${basename(dir)}-one.jsonl.lock`);
	const open = () => new Ledger({ file, id: "one", session: "session" });
	return { dir, file, lock, open };
}
it.each([
	["Thu Jan  1 00:00:01 1970 UTC", true],
	["different representation", true],
	["Thu Jan  1 00:01:01 1970 UTC", false],
] as const)("131-2 compare %s with a live pid", (started, live) => {
	const f = fixture();
	vi.spyOn(ledgerProcessStart, "read").mockReturnValue("Thu Jan  1 00:00:00 1970 UTC");
	writeFileSync(f.lock, JSON.stringify({ pid: process.pid, started, instance: "old" }), { mode: 0o600 });
	if (live) expect(f.open).toThrow(/already has a writer/);
	else expect(f.open().sessionPath).toBe("session");
});
it.each([true, false])("131-3 uses a stable machine identity, same machine: %s", (same) => {
	const f = fixture();
	const first = f.open();
	const owner = JSON.parse(readFileSync(f.lock, "utf8"));
	expect(owner.machine).toBeTypeOf("string");
	first.close();
	expect(existsSync(f.lock)).toBe(false);
	writeFileSync(
		f.lock,
		JSON.stringify({ ...owner, instance: "old", hostname: "changed", machine: same ? owner.machine : "foreign" }),
		{ mode: 0o600 },
	);
	if (same) expect(f.open).toThrow(/already has a writer/);
	else {
		const next = f.open();
		expect(next.problem).toMatch(/another machine/);
		expect(next.problem).not.toContain(owner.machine);
		next.close();
		expect(existsSync(f.lock)).toBe(false);
	}
});
it("133-1 prunes only ordinary files when archiving a torn tail", () => {
	const f = fixture();
	f.open();
	const folder = `${f.file}.invalid-dir`;
	mkdirSync(folder);
	writeFileSync(join(folder, "keep"), "keep");
	for (let i = 0; i < 6; i++) {
		appendFileSync(f.file, "{torn");
		f.open();
	}
	expect(existsSync(join(folder, "keep"))).toBe(true);
	expect(readdirSync(f.dir).filter((n) => n.includes(".invalid-") && n !== basename(folder))).toHaveLength(4);
});
it("195-1 delayed in-process contender cannot remove the winner after both check the same dead owner", () => {
	const f = fixture();
	const open = () => Ledger.forSession(join(f.dir, "ledger"), "same", f.file, "host");
	const old = open();
	const locks = join(f.dir, "ledger-locks");
	const claim = join(locks, readdirSync(locks).find((n) => n.endsWith(".claim"))!);
	const marker = join(claim, readdirSync(claim)[0]);
	const dead = { pid: 2147483647, instance: "dead" };
	writeFileSync(marker, JSON.stringify(dead));
	writeFileSync(claim.slice(0, -6), JSON.stringify(dead));
	let winner: Ledger | undefined;
	let crossed = false;
	vi.mocked(fs.unlinkSync).mockImplementation((path) => {
		if (path === marker && !crossed) {
			crossed = true;
			winner = open();
		}
		unlinkOriginal(path);
	});
	try {
		expect(open).toThrow(/already has a writer/);
		expect(crossed).toBe(true);
		expect(winner?.sessionPath).toBeDefined();
		old.close();
		expect(open).toThrow(/already has a writer/);
	} finally {
		winner?.close();
	}
});
it("130-3 refuses a ledger directory swapped after inspection", () => {
	const f = fixture();
	const folder = join(f.dir, "ledger");
	const victim = join(f.dir, "victim");
	for (const path of [folder, victim]) {
		mkdirSync(path);
		chmodSync(path, 0o755);
	}
	writeFileSync(join(victim, "other.jsonl"), "keep");
	const original = vi.mocked(fs.lstatSync).getMockImplementation()!;
	let swapped = false;
	vi.mocked(fs.lstatSync).mockImplementation(((path: string, options: undefined) => {
		const state = original(path, options);
		if (path === folder && !swapped) {
			swapped = true;
			renameSync(folder, `${folder}.old`);
			symlinkSync(victim, folder);
		}
		return state;
	}) as typeof fs.lstatSync);
	const ledger = Ledger.forSession(folder, "test", join(f.dir, "path"));
	expect(swapped).toBe(true);
	expect(ledger.sessionPath).toBeUndefined();
	expect(statSync(victim).mode & 0o777).toBe(0o755);
	expect(readdirSync(victim)).toEqual(["other.jsonl"]);
});
