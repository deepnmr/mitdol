// Runs the repository check (`npm run check`) on the tree of every commit made since the pinned upstream
// commit, each on its own: a commit must not depend on a later one to pass.
//
//   node scripts/commit-checks.mjs --out <results.json>
//
// The commits are checked out one after another in a full copy of this checkout (dependencies included), so the
// working tree is never touched. Exit code 0 only when every commit passes.
// Checks trust the developer's own HEAD history, enumerated by pin..HEAD, including its repository scripts.

import { spawnSync } from "node:child_process";
import { cpSync, lstatSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = realpathSync(fileURLToPath(new URL("../", import.meta.url)));
const outIndex = process.argv.indexOf("--out");
const out = outIndex >= 0 ? process.argv[outIndex + 1] : undefined;
if (out === undefined) {
	console.error("Usage: commit-checks.mjs --out <results.json>");
	process.exit(2);
}
// In a linked worktree `.git` is a file that points at the shared repository: a copy of the folder would share
// that repository, and checking commits out in the copy would move the original's HEAD. Run it from a main checkout.
if (!lstatSync(join(root, ".git")).isDirectory()) {
	console.error("commit-checks.mjs must run in a main checkout, not in a linked worktree");
	process.exit(2);
}
const pin = JSON.parse(readFileSync(join(root, "UPSTREAM.json"), "utf8")).commit;
if (typeof pin !== "string" || !/^[0-9a-f]{40}$/.test(pin)) throw new Error("Invalid upstream commit");
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")));

function git(cwd, args) {
	const result = spawnSync("git", args, { cwd, env, encoding: "utf8" });
	if (result.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`);
	return result.stdout;
}

git(root, ["merge-base", "--is-ancestor", pin, "HEAD"]);
const commits = git(root, ["rev-list", "--reverse", "--end-of-options", `${pin}..HEAD`]).trim().split("\n").filter((line) => line !== "");
const parent = mkdtempSync(join(tmpdir(), "commit-checks-"));
const copy = join(parent, "checkout");
const results = [];
try {
	const cloned = process.platform === "darwin" ? spawnSync("cp", ["-cR", root, copy]).status : 1;
	if (cloned !== 0) {
		rmSync(copy, { recursive: true, force: true });
		cpSync(root, copy, { recursive: true, verbatimSymlinks: true });
	}
	if (!lstatSync(copy).isDirectory() || !realpathSync(copy).startsWith(`${realpathSync(parent)}${sep}`)) throw new Error("Copy escapes temporary directory");
	if (!realpathSync(git(copy, ["rev-parse", "--absolute-git-dir"]).trim()).startsWith(`${realpathSync(copy)}${sep}`)) throw new Error("Copied git directory escapes the checkout");
	// A core.worktree setting would point the forced checkout and clean below at the original working tree.
	if (realpathSync(git(copy, ["rev-parse", "--show-toplevel"]).trim()) !== realpathSync(copy)) throw new Error("Copied work tree escapes the checkout");
	// The copy starts as the working tree; uncommitted changes there would leak into the first checkout.
	git(copy, ["checkout", "-q", "--force", "HEAD"]);
	git(copy, ["clean", "-fdq"]);
	for (const commit of commits) {
		git(copy, ["checkout", "-q", "--force", "--detach", commit]);
		git(copy, ["clean", "-fdq"]);
		const subject = git(copy, ["log", "-1", "--format=%s"]).trim();
	const check = spawnSync("npm", ["run", "check"], { cwd: copy, env, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
		const text = `${check.stdout}${check.stderr}`;
		const failed = text.split("\n").filter((line) => /check failed|error TS/.test(line)).slice(0, 5);
		results.push({ commit, subject, exit: check.status ?? 1, failed });
		console.log(`${check.status === 0 ? "ok  " : "FAIL"} ${commit.slice(0, 10)} ${subject}`);
		for (const line of failed) console.log(`     ${line.slice(0, 200)}`);
	}
} finally {
	rmSync(parent, { recursive: true, force: true });
}
writeFileSync(out, `${JSON.stringify(results, null, "\t")}\n`);
const failing = results.filter((result) => result.exit !== 0).length;
console.log(`${results.length - failing}/${results.length} commits pass on their own`);
process.exit(failing === 0 && results.length > 0 ? 0 : 1);
