// A stored ledger is replayed (and a finished job's result delivered) only when nobody but the user could have
// written it.

import {
	chmodSync,
	linkSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	rmSync,
	statSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { HostServices } from "../../src/layers/host-services.ts";
import { createJobsFeature } from "../../src/layers/jobs.ts";
import { Ledger } from "../../src/layers/ledger.ts";

const dirs: string[] = [];
afterEach(() => {
	vi.restoreAllMocks();
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A ledger folder holding one finished, undelivered job of layer "worker". */
function stored(): { folder: string; file: string } {
	const root = mkdtempSync(join(tmpdir(), "ledger-trust-"));
	dirs.push(root);
	const folder = join(root, "ledger");
	const file = join(folder, "session.jsonl");
	const ledger = new Ledger({ file, id: "test", session: "fixture" });
	ledger.add({
		id: "job-1",
		kind: "job",
		layer: "worker",
		title: "finished job",
		state: "completed",
		data: { text: "stored result" },
	});
	return { folder, file };
}

/** Opens the stored ledger as a restarted session does and returns what was delivered to the conversation. */
function resume(file: string): { delivered: string[]; ledger: Ledger } {
	const ledger = new Ledger({ file, id: "test", session: "fixture" });
	const delivered: string[] = [];
	const host = {
		ledger: () => ledger,
		isMounted: () => true,
		pi: { sendMessage: (message: { content: string }) => delivered.push(message.content) },
	} as unknown as HostServices;
	createJobsFeature(host).resume();
	return { delivered, ledger };
}

describe.skipIf(process.platform === "win32")("stored ledger trust", () => {
	it("creates the folder 0700 and the file 0600, and replays its own file", () => {
		const { folder, file } = stored();
		expect(statSync(folder).mode & 0o777).toBe(0o700);
		expect(statSync(file).mode & 0o777).toBe(0o600);
		const { delivered, ledger } = resume(file);
		expect(ledger.problem).toBeUndefined();
		expect(delivered).toHaveLength(1);
		expect(delivered[0]).toContain("stored result");
	});

	it.each([
		["the file is readable by others", ({ file }: { folder: string; file: string }) => chmodSync(file, 0o644)],
		["the file is writable by the group", ({ file }: { folder: string; file: string }) => chmodSync(file, 0o660)],
		["the folder is open to others", ({ folder }: { folder: string; file: string }) => chmodSync(folder, 0o755)],
		[
			"the file has a second name",
			({ folder, file }: { folder: string; file: string }) => linkSync(file, join(folder, "..", "other-name")),
		],
		[
			"the file is a symbolic link",
			({ folder, file }: { folder: string; file: string }) => {
				const real = join(folder, "..", "elsewhere.jsonl");
				writeFileSync(
					real,
					JSON.stringify({
						op: "put",
						record: {
							id: "planted",
							kind: "job",
							layer: "worker",
							title: "planted",
							state: "completed",
							pid: 1,
							createdAt: "x",
							updatedAt: "x",
							data: { text: "planted result" },
						},
					}),
				);
				rmSync(file);
				symlinkSync(real, file);
			},
		],
	])("delivers nothing when %s, and keeps the file aside", (_name, tamper) => {
		const paths = stored();
		tamper(paths);
		const { delivered, ledger } = resume(paths.file);
		expect(delivered).toEqual([]);
		expect(ledger.list()).toEqual([]);
		expect(ledger.problem).toContain("not taken over");
		expect(readdirSync(paths.folder).some((name) => name.includes(".untrusted-"))).toBe(true);
		// The folder is private again for the ledger that starts now.
		expect(statSync(paths.folder).mode & 0o777).toBe(0o700);
	});

	it("delivers nothing when the file belongs to another user", () => {
		const { file } = stored();
		vi.spyOn(process, "getuid").mockReturnValue(process.getuid!() + 1);
		const { delivered, ledger } = resume(file);
		expect(delivered).toEqual([]);
		expect(ledger.problem).toBeDefined();
	});

	it("uses no file at all when the ledger folder is a symbolic link", () => {
		const root = mkdtempSync(join(tmpdir(), "ledger-trust-"));
		dirs.push(root);
		mkdirSync(join(root, "real"));
		symlinkSync(join(root, "real"), join(root, "ledger"));
		const ledger = new Ledger({ file: join(root, "ledger", "session.jsonl"), id: "test", session: "fixture" });
		expect(ledger.problem).toContain("link");
		ledger.add({ id: "a", kind: "job", layer: "worker", title: "t", state: "running", data: {} });
		expect(readdirSync(join(root, "real"))).toEqual([]);
	});
});
