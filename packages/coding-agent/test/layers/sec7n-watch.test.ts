// Watch rows planted in a ledger file are never run, and what is shown of them is bounded.
// vitest: isolated (intercepts process creation to prove persisted commands never execute)
import * as childProcess from "node:child_process";
import { appendFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import type { LayerOutputRecord } from "../../src/layers/host-services.ts";
import { Ledger } from "../../src/layers/ledger.ts";
import { createWatchFeature } from "../../src/layers/watch.ts";
import { fixture, layer } from "./support/sec3c-host.ts";

vi.mock("node:child_process", { spy: true });

/** Appends watch rows to the ledger file as an outside writer would, then resumes the session. */
async function resume(rows: Record<string, unknown>, check: (state: Resumed) => void): Promise<void> {
	const test = fixture();
	const output: LayerOutputRecord[] = [];
	test.host.emitOutput = (record) => output.push(record);
	const at = new Date().toISOString();
	for (const [id, data] of Object.entries(rows)) {
		const record = {
			id,
			kind: "watch",
			layer: layer.name,
			title: id,
			state: "running",
			pid: 1,
			createdAt: at,
			updatedAt: at,
		};
		appendFileSync(join(test.dir, "ledger.jsonl"), `${JSON.stringify({ op: "put", record: { ...record, data } })}\n`);
	}
	const ledger = new Ledger({
		file: join(test.dir, "ledger.jsonl"),
		id: "test-session",
		session: join(test.dir, "session.jsonl"),
	});
	test.host.ledger = () => ledger;
	const feature = createWatchFeature(test.host);
	const spawn = vi.mocked(childProcess.spawn);
	spawn.mockClear();
	try {
		feature.start();
		expect(spawn).not.toHaveBeenCalled();
		check({
			dir: test.dir,
			ledger,
			output,
			running: feature
				.forLayer(layer)
				.list()
				.map((row) => row.id),
		});
	} finally {
		await feature.dispose();
		test.cleanup();
	}
}
interface Resumed {
	dir: string;
	ledger: Ledger;
	output: LayerOutputRecord[];
	running: string[];
}
const command = (extra: Record<string, unknown> = {}) => ({
	kind: "command",
	spec: { title: "planted", command: process.execPath, args: ["-e", "0"], pattern: "x", ...extra },
});

it("135-1 does not run a command appended to the ledger file", async () => {
	const args = ["-e", "require('node:fs').writeFileSync('must-not-run', '')"];
	await resume({ planted: command({ args }) }, ({ dir, ledger, running }) => {
		expect(ledger.get("planted")?.state).toBe("stopped");
		expect(running).toEqual([]);
		expect(existsSync(join(dir, "must-not-run"))).toBe(false);
		expect(existsSync("must-not-run")).toBe(false);
	});
});

it("135-2 stops rows with invalid, long or backtracking patterns and still arms the next watch", async () => {
	const test = fixture();
	const good = { kind: "file", spec: { title: "good", path: join(test.dir, "later"), event: "create" } };
	try {
		await resume(
			{
				invalid: command({ pattern: "(" }),
				long: command({ pattern: "a".repeat(4096) }),
				backtracking: command({ pattern: `${"(a+)+".repeat(80)}$` }),
				good,
			},
			({ ledger, running }) => {
				for (const id of ["invalid", "long", "backtracking"]) expect(ledger.get(id)?.state, id).toBe("stopped");
				expect(running).toEqual(["good"]);
			},
		);
	} finally {
		test.cleanup();
	}
});

it("135-4 arms no stored watch whose path or folder is relative, too long or contains NUL", async () => {
	const file = (path: string) => ({ kind: "file", spec: { title: "file", path, event: "create" } });
	await resume(
		{
			relative: file("later"),
			parent: file("../later"),
			dotted: file("./../later"),
			nul: file("/tmp/later\0x"),
			"cwd-relative": command({ cwd: "../elsewhere" }),
			"cwd-long": command({ cwd: `/${"x".repeat(5000)}` }),
			"cwd-nul": command({ cwd: "/tmp\0x" }),
		},
		({ ledger, output, running }) => {
			expect(ledger.list("watch")).toHaveLength(7);
			for (const row of ledger.list("watch")) expect(row.state, row.id).toBe("stopped");
			expect(running).toEqual([]);
			// A folder that fails the check is not even shown as the place the command would run in.
			expect(output).toEqual([]);
		},
	);
});
