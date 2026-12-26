import { spawnSync } from "node:child_process";
import { constants, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { git as upstreamGit, root, surface } from "./upstream-surface.mjs";
import { confinedCommand, confinementAvailable, runInNewSession } from "./confine.mjs";

const gitOptions = ["--literal-pathspecs", "-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "-c", "core.attributesFile=/dev/null"];
const git = (args, cwd) => upstreamGit([...gitOptions, ...args], cwd);

// Attributes can still select a named filter. Git has no wildcard -c switch for drivers;
// override configured commands, without reading their values or relying on this for confinement.
function disableFilters() {
	const keys = git(["config", "--null", "--name-only", "--list"]).split("\0");
	for (const key of new Set(keys)) {
		if (/^(?:filter\..+\.(?:clean|smudge|process|required)|merge\..+\.driver|diff\..+\.(?:textconv|command)|diff\.external)$/.test(key)) {
			if (key.includes("=")) throw new Error("Unsupported Git driver name containing equals");
			gitOptions.push("-c", `${key}=${key.endsWith(".required") ? "false" : ""}`);
		}
	}
}

const upstream = JSON.parse(readFileSync(join(root, "UPSTREAM.json"), "utf8"));
if (!/^[0-9a-f]{40}$/.test(upstream.commit) || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(upstream.remote)) throw new Error("Invalid upstream commit or remote");
const isolation = process.env.ENGINE_ISO_WRAPPER;
if (isolation && !isAbsolute(isolation)) throw new Error("ENGINE_ISO_WRAPPER must be absolute");
const args = process.argv.slice(2);
const rawLog = args.includes("--raw-log") ? args[args.indexOf("--raw-log") + 1] : undefined;
if (args.includes("--raw-log") && (!rawLog || rawLog.startsWith("--"))) throw new Error("--raw-log requires a path");

function run(command, argv, cwd, input) {
	const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")));
	const result = spawnSync(command, command === "git" ? [...gitOptions, ...argv] : argv, { cwd, env, input, encoding: "utf8", maxBuffer: 128 * 1024 * 1024 });
	if (result.error) throw result.error;
	return result;
}

/** Refuse linked path components before an out-of-wrapper write or removal. */
export function checkDestination(worktree, path) {
	const base = realpathSync(worktree);
	const rel = relative(resolve(worktree), resolve(path));
	if (rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) throw new Error("Destination is outside worktree");
	let current = base;
	for (const part of rel.split(sep)) {
		current = join(current, part);
		let stat;
		try { stat = lstatSync(current); } catch (error) { if (error.code === "ENOENT") continue; throw error; }
		if (stat.isSymbolicLink()) throw new Error("Destination contains a symlink");
	}
}

function requireSuccess(result) {
	if (result.status !== 0) throw new Error(result.stderr || result.stdout || `Command exit ${result.status}`);
	return result.stdout;
}

export function prepareCheck(worktree, source = root) {
	if (!existsSync(join(source, "node_modules"))) throw new Error("Main repository node_modules is required for --check");
	const links = ["node_modules"];
	for (const parent of ["packages", "apps"]) {
		if (!existsSync(join(source, parent))) continue;
		for (const entry of readdirSync(join(source, parent), { withFileTypes: true })) {
			const relative = join(parent, entry.name, "node_modules");
			if (entry.isDirectory() && existsSync(join(source, relative))) links.push(relative);
		}
	}
	for (const relative of links) {
		const destination = join(worktree, relative);
		checkDestination(worktree, destination);
		if (existsSync(destination)) continue;
		mkdirSync(dirname(destination), { recursive: true });
		// npm check writes node_modules/.cache/check, and check code could write package entries too.
		// Clone dependencies rather than sharing writable links. Relative workspace links now resolve
		// against this worktree, which also avoids TypeScript inferring types from the source checkout.
		cpSync(join(source, relative), destination, { recursive: true, verbatimSymlinks: true, mode: constants.COPYFILE_FICLONE, filter: (path) => path !== join(source, relative, ".cache") });
		mkdirSync(join(destination, ".cache"), { recursive: true });
	}
	for (const relative of ["packages/ai/src/providers/data"]) {
		if (!existsSync(join(source, relative))) continue;
		const destination = join(worktree, relative);
		checkDestination(worktree, destination);
		rmSync(destination, { recursive: true, force: true });
		mkdirSync(dirname(destination), { recursive: true });
		cpSync(join(source, relative), destination, { recursive: true });
	}
}

async function check(worktree, signal, name) {
	if (!isolation) throw new Error("--check requires absolute ENGINE_ISO_WRAPPER");
	const confined = confinementAvailable();
	if (!confined && !args.includes("--unconfined")) throw new Error("Filesystem confinement unavailable; refusing foreign checks without explicit --unconfined");
	if (!confined) console.warn("WARNING: --unconfined runs upstream code with the caller's rights");
	console.log(`check confinement: ${confined ? "active" : "unconfined"}`);
	const temp = mkdtempSync(join(tmpdir(), "upstream-check-"));
	const copy = join(temp, "checkout");
	try {
		// No foreign code ever executes in the rehearsal worktree or shares its Git administration.
		requireSuccess(run("git", ["clone", "--no-hardlinks", "--local", "--no-checkout", worktree, copy], root));
		requireSuccess(run("git", ["checkout", "--detach", "HEAD"], copy));
		prepareCheck(copy);
		const home = join(copy, ".check-home"), scratch = join(copy, ".check-tmp");
		mkdirSync(home); mkdirSync(scratch);
		const argv = confined ? confinedCommand("npm", ["run", "check"], { writable: [copy] }) : ["npm", "run", "check"];
		const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => /^(PATH|LANG|LC_ALL|TERM|ENGINE_ISO_WRAPPER|RUSTUP_HOME|CARGO_HOME)$/.test(name)));
		return await runInNewSession(isolation, argv, { cwd: copy, signal, rawLog: rawLog && `${rawLog}.${name}`, env: { ...env, HOME: home, ISO_HOME: home, RUN_TMP: scratch, TMPDIR: scratch, NODE_COMPILE_CACHE: join(scratch, "node-cache"), PI_REHEARSAL: "1" } });
	} finally {
		// This copy is tainted: never run host Git against it, even for cleanup.
		rmSync(temp, { recursive: true, force: true });
	}
}

export function cleanup(steps) {
	const errors = [];
	for (const step of steps) {
		try { step(); } catch (error) { errors.push(error.message); }
	}
	if (errors.length) throw new Error(`Cleanup failures: ${errors.join("; ")}`);
}

async function rehearse(count) {
	// `--verify` prints the one commit and nothing else (with `--end-of-options`, rev-parse echoes that option).
	const base = git(["rev-parse", "--verify", "--quiet", `${upstream.commit}~${count}^{commit}`]).trim();
	const head = git(["rev-parse", "HEAD"]).trim();
	mkdirSync(tmpdir(), { recursive: true });
	const temp = mkdtempSync(join(tmpdir(), "upstream-rehearse-"));
	const worktree = join(temp, "worktree");
	const branch = `upstream-rehearse-${process.pid}-${Date.now()}`;
	let added = false;
	const clean = () => {
		cleanup([
			() => { if (added) requireSuccess(run("git", ["-c", "core.hooksPath=/dev/null", "worktree", "remove", "--force", worktree], root)); },
			() => { const present = git(["branch", "--list", branch]).trim(); if (present) requireSuccess(run("git", ["-c", "core.hooksPath=/dev/null", "branch", "-D", branch], root)); },
			() => rmSync(temp, { force: true, recursive: true }),
			() => requireSuccess(run("git", ["-c", "core.hooksPath=/dev/null", "worktree", "prune"], root)),
		]);
	};
	// A stop kills the running check; its rejection then runs every cleanup on the way out.
	const stop = new AbortController();
	const interrupted = () => { process.exitCode = 130; stop.abort(new Error("interrupted")); };
	const stopSignals = ["SIGINT", "SIGTERM", "SIGHUP"];
	for (const name of stopSignals) process.once(name, interrupted);
	try {
		requireSuccess(run("git", ["-c", "core.hooksPath=/dev/null", "worktree", "add", "-b", branch, worktree, base], root));
		added = true;
		if (args.includes("--check")) {
			console.log(`base-check: ${await check(worktree, stop.signal, "base") === 0 ? "pass" : "fail"}`);
		}
		const originals = new Set(git(["ls-tree", "-r", "--name-only", "-z", "--end-of-options", upstream.commit]).split("\0"));
		const oldFiles = new Set(git(["ls-tree", "-r", "--name-only", "-z", "--end-of-options", base]).split("\0"));
		const files = git(["diff", "--no-renames", "--name-only", "-z", "--end-of-options", `${upstream.commit}..${head}`]).split("\0").filter(Boolean);
		const skew = [];
		for (const file of files) {
			const patch = git(["diff", "--no-ext-diff", "--no-textconv", "--no-renames", "--binary", "--end-of-options", `${upstream.commit}..${head}`, "--", file]);
			const applied = run("git", ["apply", "--3way"], worktree, patch);
			if (applied.status === 0) continue;
			if (!originals.has(file)) throw new Error(`Patch failed for added file ${file}: ${applied.stderr}`);
			skew.push(file);
			if (oldFiles.has(file)) requireSuccess(run("git", ["restore", "--source=HEAD", "--staged", "--worktree", "--", file], worktree));
			else {
				requireSuccess(run("git", ["update-index", "--force-remove", "--", file], worktree));
				checkDestination(worktree, join(worktree, file));
				rmSync(join(worktree, file), { force: true, recursive: true });
			}
		}
		console.log(`base-skew: ${skew.length}${skew.length ? `\n${skew.join("\n")}` : ""}`);
		requireSuccess(run("git", ["-c", "user.name=Upstream rehearsal", "-c", "user.email=rehearsal@localhost", "-c", "core.hooksPath=/dev/null", "commit", "--allow-empty", "-m", "Apply fork changes for upstream rehearsal"], worktree));
		const merged = run("git", ["-c", "user.name=Upstream rehearsal", "-c", "user.email=rehearsal@localhost", "-c", "core.hooksPath=/dev/null", "merge", "--no-ff", "--no-edit", upstream.commit], worktree);
		const conflicts = git(["diff", "--name-only", "--diff-filter=U"], worktree).trim().split("\n").filter(Boolean);
		console.log(`Rehearsal ${count}: ${conflicts.length} conflicted files${conflicts.length ? `\n${conflicts.join("\n")}` : ""}`);
		if (merged.status !== 0 && conflicts.length === 0) throw new Error(merged.stderr || merged.stdout);
		let code = conflicts.length ? 1 : 0;
		if (args.includes("--check") && code === 0) {
			const status = await check(worktree, stop.signal, "merged");
			console.log(`merged-check: exit ${status}`);
			if (status !== 0) code = 1;
		}
		return code;
	} finally {
		for (const name of stopSignals) process.removeListener(name, interrupted);
		clean();
		console.log("Cleanup: temporary worktree and branch removed");
	}
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) try {
	disableFilters();
	if (args.includes("--merge")) {
		console.log(`Manual upstream merge:\ngit fetch ${upstream.remote}\ngit merge --no-ff ${upstream.remote}/main\n\"$ENGINE_ISO_WRAPPER\" npm run check\n\"$ENGINE_ISO_WRAPPER\" npm test`);
	} else if (args.includes("--rehearse")) {
		const next = args[args.indexOf("--rehearse") + 1];
		const count = !next || next.startsWith("--") ? 300 : Number(next);
		if (!Number.isSafeInteger(count) || count < 1) throw new Error("--rehearse requires a positive integer");
		process.exitCode = await rehearse(count);
	} else {
		if (args.includes("--fetch")) requireSuccess(run("git", ["fetch", upstream.remote], root));
		const ref = `${upstream.remote}/main`;
		const ahead = git(["rev-list", "--count", "--end-of-options", `${upstream.commit}..${ref}`]).trim();
		const touched = new Set(git(["diff", "--name-only", "-z", "--end-of-options", upstream.commit, ref]).split("\0"));
		const overlap = surface(root, upstream.commit).files.filter((file) => touched.has(file.path));
		console.log(`Upstream dry-run: ${ahead} commits ahead; ${overlap.length} overlapping pi-origin files${overlap.length ? `\n${overlap.map((file) => file.path).join("\n")}` : ""}`);
	}
} catch (error) {
	console.error(`Upstream sync: ${error.message}`);
	process.exitCode ??= 1;
}
