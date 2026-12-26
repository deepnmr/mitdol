import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

test("commit checks reject noncanonical pins before invoking Git", () => {
	const root = mkdtempSync(join(tmpdir(), "commit-pin-"));
	try {
		mkdirSync(join(root, "scripts")); mkdirSync(join(root, ".git"));
		copyFileSync(new URL("./commit-checks.mjs", import.meta.url), join(root, "scripts/commit-checks.mjs"));
		writeFileSync(join(root, "UPSTREAM.json"), JSON.stringify({ commit: "HEAD" }));
		const result = spawnSync(process.execPath, [join(root, "scripts/commit-checks.mjs"), "--out", join(root, "out")], { encoding: "utf8" });
		assert.match(result.stderr, /Invalid upstream commit/);
	} finally { rmSync(root, { recursive: true, force: true }); }
});

test("commit checks remove inherited git routing for every child", () => {
	const root = mkdtempSync(join(tmpdir(), "commit-checks-test-"));
	try {
		const repo = join(root, "repo");
		mkdirSync(join(repo, "scripts"), { recursive: true });
		mkdirSync(join(repo, ".git"));
		mkdirSync(join(root, "bin"));
		copyFileSync(new URL("./commit-checks.mjs", import.meta.url), join(repo, "scripts/commit-checks.mjs"));
		writeFileSync(join(repo, "UPSTREAM.json"), JSON.stringify({ commit: "a".repeat(40) }));
		const log = join(root, "env.log");
		const program = `#!${process.execPath}\nimport { appendFileSync } from 'node:fs'; import { join } from 'node:path'; appendFileSync(${JSON.stringify(log)},JSON.stringify(Object.keys(process.env).filter(k=>k.startsWith('GIT_')))+'\\n'); if(process.argv[2]==='rev-parse')console.log(process.argv.includes('--show-toplevel')?process.cwd():join(process.cwd(),'.git')); if(process.argv[2]==='rev-list')console.log('b'.repeat(40)); if(process.argv[2]==='log')console.log('test');`;
		for (const name of ["git", "npm"]) writeFileSync(join(root, "bin", name), program, { mode: 0o755 });
		const result = spawnSync(process.execPath, [join(repo, "scripts/commit-checks.mjs"), "--out", join(root, "out.json")], { env: { ...process.env, PATH: `${join(root, "bin")}:${process.env.PATH}`, GIT_DIR: "/wrong", GIT_WORK_TREE: "/wrong", GIT_INDEX_FILE: "/wrong" }, encoding: "utf8" });
		assert.equal(result.status, 0, result.stderr);
		for (const line of readFileSync(log, "utf8").trim().split("\n")) assert.deepEqual(JSON.parse(line), []);
	} finally { rmSync(root, { recursive: true, force: true }); }
});
