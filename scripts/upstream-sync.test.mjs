import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { confinementAvailable } from "./confine.mjs";
import { cleanup, prepareCheck } from "./upstream-sync.mjs";

test("rehearsal copies only allowed generated inputs and owns its check cache", () => {
	const temp = mkdtempSync(join(tmpdir(), "sync-test-"));
	try {
		const source = join(temp, "source"), worktree = join(temp, "worktree");
		mkdirSync(join(source, "node_modules/.cache/check"), { recursive: true });
		mkdirSync(join(source, "node_modules/pkg"));
		mkdirSync(join(source, "packages/ai/src/providers/data"), { recursive: true });
		mkdirSync(worktree);
		writeFileSync(join(source, "packages/ai/.env"), "private");
		writeFileSync(join(source, "packages/ai/src/providers/data/catalog.json"), "{}");
		prepareCheck(worktree, source);
		assert.equal(existsSync(join(worktree, "packages/ai/.env")), false);
		assert.equal(existsSync(join(worktree, "packages/ai/src/providers/data/catalog.json")), true);
		assert.notEqual(realpathSync(join(worktree, "node_modules/.cache")), realpathSync(join(source, "node_modules/.cache")));
		writeFileSync(join(worktree, "node_modules/.cache/owned"), "worktree");
		assert.equal(existsSync(join(source, "node_modules/.cache/owned")), false);
	} finally { rmSync(temp, { recursive: true, force: true }); }
});

test("all cleanup steps run before failures are reported", () => {
	const seen = [];
	assert.throws(() => cleanup([() => { seen.push(1); throw new Error("first"); }, () => { seen.push(2); throw new Error("second"); }, () => seen.push(3)]), /first; second/);
	assert.deepEqual(seen, [1, 2, 3]);
});

test("prepareCheck refuses linked parents before writing generated inputs", () => {
	const temp = mkdtempSync(join(tmpdir(), "sync-link-"));
	try {
		const source = join(temp, "source"), worktree = join(temp, "worktree"), outside = join(temp, "outside");
		mkdirSync(join(source, "node_modules"), { recursive: true });
		mkdirSync(join(source, "packages/ai/src/providers/data"), { recursive: true });
		writeFileSync(join(source, "packages/ai/src/providers/data/catalog.json"), "{}");
		mkdirSync(worktree); mkdirSync(outside);
		symlinkSync(outside, join(worktree, "packages"));
		assert.throws(() => prepareCheck(worktree, source), /symlink|outside/i);
		assert.equal(existsSync(join(outside, "ai")), false);
	} finally { rmSync(temp, { recursive: true, force: true }); }
});

test("prepareCheck replaces generated destination trees without following nested links", () => {
	const temp = mkdtempSync(join(tmpdir(), "sync-generated-"));
	try {
		const source = join(temp, "source"), worktree = join(temp, "worktree"), outside = join(temp, "outside");
		mkdirSync(join(source, "node_modules"), { recursive: true });
		for (const base of [source, worktree]) mkdirSync(join(base, "packages/ai/src/providers/data"), { recursive: true });
		writeFileSync(join(source, "packages/ai/src/providers/data/catalog.json"), "new");
		writeFileSync(outside, "unchanged");
		symlinkSync(outside, join(worktree, "packages/ai/src/providers/data/catalog.json"));
		prepareCheck(worktree, source);
		assert.equal(readFileSync(outside, "utf8"), "unchanged");
		assert.equal(readFileSync(join(worktree, "packages/ai/src/providers/data/catalog.json"), "utf8"), "new");
	} finally { rmSync(temp, { recursive: true, force: true }); }
});

test("foreign checks use separate clones and never run host git after code execution", () => {
	const source = readFileSync(new URL("./upstream-sync.mjs", import.meta.url), "utf8");
	assert.match(source, /\["-c", "core.hooksPath=\/dev\/null", "worktree", "add"/);
	assert.match(source, /"core.fsmonitor=false"/);
	assert.match(source, /"clone", "--no-hardlinks", "--local", "--no-checkout"/);
	const afterCheck = source.slice(source.indexOf("return await runInNewSession("), source.indexOf("export function cleanup"));
	assert.doesNotMatch(afterCheck, /run\("git"|git\(\[/);
	assert.match(afterCheck, /rmSync\(temp/);
});

// Build the history from objects, without touching the caller's index, Git config or remotes.
async function fixture(t, scenario) {
	const temp = realpathSync(mkdtempSync(join(tmpdir(), "sync-history-")));
	t.after(() => rmSync(temp, { recursive: true, force: true }));
	const root = join(temp, "main"), home = join(temp, "home"), bin = join(temp, "bin");
	for (const folder of [home, bin, join(root, "node_modules"), join(root, "scripts")]) mkdirSync(folder, { recursive: true });
	const env = { HOME: home, TMPDIR: temp, PATH: process.env.PATH };
	const git = (args, input) => execFileSync("git", ["-c", "core.hooksPath=/dev/null", "-c", "user.name=Fixture", "-c", "user.email=test@localhost", ...args], { cwd: root, env, input, encoding: "utf8" }).trim();
	git(["init", "-q", "-b", "main"]);
	git(["config", "filter.fixture.required", "false"]);
	const marker = join(temp, "MARKER"), config = join(root, ".git/config"), hooks = join(root, ".git/hooks");
	mkdirSync(hooks, { recursive: true });
	// Only inert data: no executable hooks or configuration commands, even in the warning path.
	const paths = scenario === "settings" ? [config, join(hooks, "fixture.txt")] : [];
	const check = `const fs = require('node:fs');
		const errors = ${JSON.stringify(paths)}.map(path => {
			try { fs.appendFileSync(path, path === ${JSON.stringify(config)} ? '\\n# fixture\\n' : ''); return null; }
			catch (error) { return error.code; }
		});
		fs.writeFileSync('results.json', JSON.stringify(errors));
		process.stdout.write('query \\u001b[6n unfinished');
		${scenario === "interrupt" ? "console.log('check is running'); setInterval(() => {}, 1000);" : ""}`;
	const blob = (name, text) => `100644 blob ${git(["hash-object", "-w", "--stdin"], text)}\t${name}\n`;
	const files = blob("check.cjs", check) + blob("package.json", JSON.stringify({ scripts: { check: "node check.cjs" } }));
	const base = git(["commit-tree", git(["mktree"], files), "-m", "base"]);
	const pin = git(["commit-tree", git(["mktree"], files + blob("upstream", "change")), "-p", base, "-m", "pin"]);
	const fork = git(["commit-tree", git(["mktree"], files + blob("upstream", "change") + blob("local", "addition")), "-p", pin, "-m", "fork"]);
	git(["update-ref", "HEAD", fork]);
	writeFileSync(join(root, "UPSTREAM.json"), JSON.stringify({ commit: pin, remote: "upstream" }));
	for (const file of ["brand.json", "scripts/upstream-sync.mjs", "scripts/upstream-surface.mjs", "scripts/confine.mjs", "scripts/terminal-text.mjs"]) {
		copyFileSync(new URL(`../${file}`, import.meta.url), join(root, file));
	}

	// Both observers run on the host. Only host Git entering a checked folder can set MARKER;
	// there is no executable Git config or dependency on a particular fsmonitor implementation.
	const log = join(temp, "events");
	const executable = (name, script) => writeFileSync(join(bin, name), `#!/bin/sh\nset -eu\n${script}\n`, { mode: 0o700 });
	executable("git", `printf 'git\\t%s\\t%s\\n' "$(pwd -P)" "$*" >> "$TMPDIR/events"
		if [ -f results.json ]; then : > "$TMPDIR/MARKER"; fi
		PATH=$ORIGINAL_PATH exec git "$@"`);
	executable("observe", `"$@"
		printf 'checked\\t%s\\t%s\\n' "$(pwd -P)" "$(cat results.json)" >> "$(dirname "$0")/../events"`);
	const command = ["scripts/upstream-sync.mjs", "--rehearse", "1", "--check", "--raw-log", join(temp, "raw")];
	const options = {
		cwd: root, encoding: "utf8", timeout: 60_000,
		env: { ...env, PATH: `${bin}:${env.PATH}`, ORIGINAL_PATH: env.PATH, ENGINE_ISO_WRAPPER: join(bin, "observe") },
	};
	if (scenario === "interrupt") {
		const flags = confinementAvailable() ? [] : ["--unconfined"];
		const rehearsal = spawn(process.execPath, [...command, ...flags], { ...options, stdio: ["ignore", "pipe", "inherit"] });
		const closed = once(rehearsal, "close");
		let output = "";
		rehearsal.stdout.setEncoding("utf8").on("data", (chunk) => {
			if (!output.includes("check is running") && (output + chunk).includes("check is running")) rehearsal.kill("SIGTERM");
			output += chunk;
		});
		assert.deepEqual(await closed, [130, null], output);
		assert.match(output, /Cleanup: temporary worktree and branch removed/);
		assert.deepEqual(readdirSync(temp).filter((name) => name.startsWith("upstream-")), []);
		assert.equal(git(["branch", "--list", "upstream-rehearse-*"]), "");
		return;
	}
	const run = (...flags) => spawnSync(process.execPath, [...command, ...flags], options);
	const digest = () => createHash("sha256").update(readFileSync(config)).digest("hex");
	const before = digest(), entries = readdirSync(hooks);
	const available = confinementAvailable();
	let result = run();
	if (scenario === "settings") {
		assert.equal(digest(), before, "main .git/config changed");
		assert.deepEqual(readdirSync(hooks), entries);
	}
	assert.equal(existsSync(marker), false, "MARKER existed");
	if (!available) {
		assert.equal(result.status, 1, result.stderr);
		assert.match(result.stderr, /confinement unavailable; refusing foreign checks without explicit --unconfined/i);
		assert.doesNotMatch(readFileSync(log, "utf8"), /^checked\t/m);
		result = run("--unconfined");
		assert.match(result.stderr, /WARNING: --unconfined runs upstream code with the caller's rights/);
	}
	assert.equal(result.status, 0, result.error?.message ?? result.stdout + result.stderr);
	assert.match(result.stdout, /^query \\u\{1b\}\[6n unfinished\nbase-check: pass$/m);
	assert.match(result.stdout, /^query \\u\{1b\}\[6n unfinished\nmerged-check: exit 0$/m);
	assert.ok(!result.stdout.includes("\u001b"));
	for (const name of ["base", "merged"]) assert.ok(readFileSync(join(temp, `raw.${name}`), "utf8").endsWith("query \u001b[6n unfinished"));
	const events = readFileSync(log, "utf8").trim().split("\n").map((line) => line.split("\t"));
	const checks = events.filter(([kind]) => kind === "checked");
	const calls = events.filter(([kind]) => kind === "git").map(([, , args]) => args);
	assert.ok(calls.some(args => args.includes(" apply --3way")), "the fixture must exercise patch application");
	for (const args of calls) assert.match(args, /(?:^| )-c core\.hooksPath=\/dev\/null(?: |$)/, args);
	assert.equal(checks.length, 2, result.stdout);
	assert.equal(existsSync(marker), false, "MARKER existed");
	assert.ok(events.some(([kind, , args]) => kind === "git" && args.includes("-c filter.fixture.required=false")));
	for (const event of checks) {
		const [, folder, report] = event;
		const later = events.slice(events.indexOf(event) + 1).filter(([kind, cwd, args]) => kind === "git" && (cwd === folder || args.includes(folder)));
		assert.equal(later.length, 0, `host Git after check: ${later[0]?.[2]}`);
		assert.equal(existsSync(folder), false, "checked folder was not removed");
		const errors = JSON.parse(report);
		assert.equal(errors.length, paths.length);
		if (available) for (const code of errors) assert.match(code, /^(EPERM|EACCES|EROFS)$/);
	}
	assert.notEqual(checks[0][1], checks[1][1]);
	if (available) assert.equal(result.stdout.match(/^confinement invocation probe: pass$/gm)?.length, 2);
}

test("a checked tree cannot redirect later git work", (t) => fixture(t, "git"));
test("a checked tree cannot change the main repository's git settings", (t) => fixture(t, "settings"));
test("a stopped rehearsal ends its running check and removes the temporary folders and branch", (t) => fixture(t, "interrupt"));
