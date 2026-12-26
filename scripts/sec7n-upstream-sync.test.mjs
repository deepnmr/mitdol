import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

test("o158-1 a relative hooks folder in the rehearsed history runs no hook", (t) => {
	const temp = realpathSync(mkdtempSync(join(tmpdir(), "sync-hooks-")));
	t.after(() => rmSync(temp, { recursive: true, force: true }));
	const root = join(temp, "main"), home = join(temp, "home"), marker = join(temp, "MARKER");
	for (const folder of [home, join(root, "scripts")]) mkdirSync(folder, { recursive: true });
	const env = { HOME: home, TMPDIR: temp, PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: "1" };
	const git = (args, cwd = root) => execFileSync("git", ["-c", "user.name=Fixture", "-c", "user.email=test@localhost", ...args], { cwd, env, encoding: "utf8" }).trim();
	const commit = (message) => { git(["add", "-A"]); git(["-c", "core.hooksPath=/dev/null", "commit", "-q", "-m", message]); return git(["rev-parse", "HEAD"]); };
	git(["init", "-q", "-b", "main"]);

	// The old upstream commit carries an executable hook for every step that writes the index or moves HEAD.
	mkdirSync(join(root, ".hooks"));
	for (const name of ["post-index-change", "post-checkout", "post-merge", "pre-commit", "post-commit", "pre-merge-commit", "commit-msg", "prepare-commit-msg", "reference-transaction"])
		writeFileSync(join(root, ".hooks", name), `#!/bin/sh\necho ${name} >> '${marker}'\n`, { mode: 0o755 });
	writeFileSync(join(root, "skewed"), "old\n");
	commit("base");
	writeFileSync(join(root, "skewed"), "changed upstream\n");
	writeFileSync(join(root, "added-upstream"), "new\n");
	const pin = commit("pin");
	// Fork changes: one applies, one needs git restore, one needs git update-index.
	writeFileSync(join(root, "skewed"), "changed by the fork\n");
	writeFileSync(join(root, "added-upstream"), "changed by the fork\n");
	writeFileSync(join(root, "fork-only"), "fork\n");
	writeFileSync(join(root, "UPSTREAM.json"), JSON.stringify({ commit: pin, remote: "upstream" }));
	for (const file of ["brand.json", "scripts/upstream-sync.mjs", "scripts/upstream-surface.mjs", "scripts/confine.mjs", "scripts/terminal-text.mjs"])
		copyFileSync(new URL(`../${file}`, import.meta.url), join(root, file));
	commit("fork");
	git(["config", "core.hooksPath", ".hooks"]);
	assert.equal(existsSync(marker), false);

	const result = spawnSync(process.execPath, ["scripts/upstream-sync.mjs", "--rehearse", "1"], { cwd: root, env, encoding: "utf8", timeout: 60_000 });
	assert.match(result.stdout, /^base-skew: 2$/m, result.stderr);
	assert.match(result.stdout, /^added-upstream$/m);
	assert.match(result.stdout, /^skewed$/m);
	assert.match(result.stdout, /^Rehearsal 1: /m);
	assert.equal(existsSync(marker), false, "a hook of the rehearsed history ran");

	// The hooks are live: the same kind of worktree runs them when git is called without the override.
	const worktree = join(temp, "plain");
	git(["worktree", "add", "-q", "--detach", worktree, `${pin}~1`]);
	writeFileSync(join(worktree, "skewed"), "index write\n");
	git(["update-index", "skewed"], worktree);
	assert.equal(existsSync(marker), true);
});
