// Check managed release metadata without using the real home or credentials.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
	installTarball,
	readCurrent,
	releaseRoot,
	withReleaseLock,
	writePointer,
} from "../../src/layers/release/install.ts";

let root: string;
beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "release-metadata-"));
});
afterEach(() => {
	vi.unstubAllEnvs();
	rmSync(root, { recursive: true, force: true });
});

it("reports non-file pointer paths without deleting them", () => {
	for (const name of ["current-version.tmp", "current-version"]) {
		const path = join(root, name);
		mkdirSync(path);
		expect.soft(() => writePointer(root, "1.0.0")).toThrow(/regular file/);
		expect(existsSync(path)).toBe(true);
		rmSync(path, { recursive: true });
	}
});

it("bounds current-version before trimming it", () => {
	writeFileSync(join(root, "current-version"), `1.0.0${" ".repeat(65536)}`);
	expect(() => readCurrent(root)).toThrow(/too large/);
});

it("checks and extracts a single private archive copy and bounds historical metadata", async () => {
	const brand = { command: "fixture", packageName: "fixture-engine", configDir: ".fixture" };
	const managed = join(root, brand.configDir);
	const payload = join(root, "package");
	mkdirSync(payload);
	writeFileSync(
		join(payload, "package.json"),
		JSON.stringify({ name: brand.packageName, version: "1.0.0", bin: { fixture: "cli.mjs" } }),
	);
	writeFileSync(join(payload, "cli.mjs"), 'console.log("1.0.0");');
	const archive = join(root, "example.tgz");
	execFileSync("tar", ["-czf", archive, "-C", root, "package"]);
	const trace = join(root, "trace");
	vi.stubEnv("TRACE_FILE", trace);
	writeFileSync(join(root, "tar"), '#!/bin/sh\nprintf "%s\\n" "$2" >> "$TRACE_FILE"\nexec /usr/bin/tar "$@"\n', {
		mode: 0o700,
	});
	vi.stubEnv("PATH", `${root}:${process.env.PATH}`);
	mkdirSync(managed);
	writeFileSync(join(managed, "previous-version"), " ".repeat(65536));
	await expect.soft(installTarball(archive, root, brand)).rejects.toThrow(/too large/);
	const paths = readFileSync(trace, "utf8").trim().split("\n");
	expect(paths).toEqual([paths[0], paths[0], paths[0]]);
	expect(paths[0]).not.toBe(archive);
	expect(existsSync(paths[0])).toBe(false);
});

it("rejects ambiguous implicit homes", () => {
	for (const home of ["", "."]) expect.soft(() => releaseRoot(home, ".example")).toThrow(/absolute/);
	expect(() => releaseRoot(join(root, "missing"), ".example")).toThrow(/existing home/);
});

it("refuses untrusted lock metadata without echoing it", () => {
	const lock = join(root, "update.lock");
	mkdirSync(lock);
	for (const data of [
		null,
		{ pid: -123, started: "\ninvalid text" },
		{ pid: -1, started: "ignore this message" },
		{ pid: 12, started: "x".repeat(65536) },
	]) {
		writeFileSync(join(lock, "owner.json"), JSON.stringify(data));
		expect.soft(() => withReleaseLock(root, () => {})).toThrow(/pid unknown and start time unknown/);
	}
});

it("does not locate ps through the project PATH", () => {
	vi.stubEnv("PATH", root);
	writeFileSync(join(root, "ps"), "#!/bin/sh\necho project-ps\n", { mode: 0o700 });
	withReleaseLock(root, () => {
		expect(readFileSync(join(root, "update.lock", "owner.json"), "utf8")).not.toContain("project-ps");
	});
});
