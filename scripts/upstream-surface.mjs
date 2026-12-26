import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const root = fileURLToPath(new URL("../", import.meta.url));
export const MAX_UPSTREAM_FILES = 57;

export function git(args, cwd = root) {
	const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")));
	return execFileSync("git", args, { cwd, env, encoding: "utf8", maxBuffer: 128 * 1024 * 1024 });
}

export function surface(cwd, pin, revision) {
	if (!/^[0-9a-f]{40}$/.test(pin)) throw new Error("Invalid upstream commit");
	try { git(["merge-base", "--is-ancestor", pin, "HEAD"], cwd); }
	catch { throw new Error("Pinned upstream commit must be a commit ancestor of HEAD"); }
	const fetched = git(["for-each-ref", "--format=%(objectname)", "refs/remotes/upstream/main"], cwd).trim();
	if (!fetched) throw new Error("Fetched upstream/main history is required");
	// The pin is a commit of upstream's history: when that history has been fetched, the pin must lie on it.
	// (Upstream moves on after the pin, so the two are not expected to be equal.)
	if (fetched) {
		try { git(["merge-base", "--is-ancestor", pin, fetched], cwd); }
		catch { throw new Error("Pinned upstream commit is not part of the fetched upstream/main history"); }
	}
	const originals = new Set(git(["ls-tree", "-r", "--name-only", "-z", pin], cwd).split("\0"));
	const range = revision ? `${pin}..${revision}` : pin;
	const rows = git(["diff", "--no-renames", "--numstat", "-z", range], cwd).split("\0").filter(Boolean);
	const files = [];
	for (const row of rows) {
		const [added, deleted, path] = row.split("\t");
		if (!originals.has(path) || path === "package-lock.json") continue;
		let additions = Number(added);
		let deletions = Number(deleted);
		if (!Number.isFinite(additions + deletions)) throw new Error(`Cannot budget binary pi-origin file: ${path}`);
		if (path === "packages/coding-agent/package.json") {
			const before = JSON.parse(git(["show", `${pin}:${path}`], cwd));
			const after = JSON.parse(revision ? git(["show", `${revision}:${path}`], cwd) : readFileSync(resolve(cwd, path), "utf8"));
			({ added: additions, deleted: deletions } = packageChanges(before, after));
		}
		if (additions + deletions > 0) files.push({ path, added: additions, deleted: deletions });
	}
	const lines = files.reduce((sum, file) => sum + file.added + file.deleted, 0);
	return { files, fileCount: files.length, lines, withinBudget: files.length <= MAX_UPSTREAM_FILES && lines <= 1500 };
}

export function packageChanges(before, after) {
	const normalized = { ...after };
	for (const key of ["name", "configDir"]) {
		if (Object.hasOwn(before, key)) normalized[key] = before[key];
		else delete normalized[key];
	}
	const oldBins = Object.values(before.bin ?? {});
	const newBins = Object.values(after.bin ?? {});
	if (oldBins.length === newBins.length && oldBins.every((value, index) => value === newBins[index])) normalized.bin = before.bin;
	const temp = mkdtempSync(join(tmpdir(), "surface-json-"));
	try {
		const a = join(temp, "before.json");
		const b = join(temp, "after.json");
		writeFileSync(a, `${JSON.stringify(before, null, "\t")}\n`);
		writeFileSync(b, `${JSON.stringify(normalized, null, "\t")}\n`);
		let output;
		try { output = git(["diff", "--no-ext-diff", "--no-textconv", "--text", "--no-index", "--numstat", "--", a, b], temp); }
		catch (error) { if (error.status !== 1) throw error; output = error.stdout; }
		const [added = "0", deleted = "0"] = output.trim().split("\t");
		if (!Number.isFinite(Number(added) + Number(deleted))) throw new Error("Cannot budget package.json: nonnumeric diff result");
		return { added: Number(added), deleted: Number(deleted) };
	} finally { rmSync(temp, { recursive: true, force: true }); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	try {
		const pin = JSON.parse(readFileSync(resolve(root, "UPSTREAM.json"), "utf8")).commit;
		const result = surface(root, pin);
		if (process.argv.includes("--json")) console.log(JSON.stringify(result, null, 2));
		else console.log(`Upstream surface: ${result.fileCount}/${MAX_UPSTREAM_FILES} files, ${result.lines}/1500 lines; ${result.withinBudget ? "PASS" : "FAIL"}`);
		process.exitCode = result.withinBudget ? 0 : 1;
	} catch (error) {
		console.error(error.message);
		process.exitCode = 1;
	}
}
