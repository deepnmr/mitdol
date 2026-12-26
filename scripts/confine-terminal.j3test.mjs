// Runs only inside checklist item J3 (scripts/checklist/items/j.mjs): these tests need the real sandbox, which cannot be
// applied inside the isolation wrapper's own sandbox, and only J3 has the exception for that. The name keeps the file out
// of the "*.test.mjs" bundle.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { confinedCommand } from "./confine.mjs";
import { callerOf, inNewTerminal, NOISE_SHOWN, NOISY_CHILD, TERMINAL_CHILD, terminalReport } from "./confine-test-support.mjs";

function confined(t, code) {
	const temp = mkdtempSync(join(tmpdir(), "confine-tty-"));
	t.after(() => rmSync(temp, { recursive: true, force: true }));
	const writable = join(temp, "clone");
	mkdirSync(writable);
	return confinedCommand(process.execPath, ["-e", code], { writable: [writable] });
}

test("the confinement keeps the caller's terminal out of reach", (t) => {
	// The same terminal without confinement: the probe does reach a device that is there.
	assert.deepEqual(terminalReport(inNewTerminal(process.execPath, ["-e", TERMINAL_CHILD]))["/dev/tty"], { open: "ok", query: true });
	const [command, ...args] = confined(t, TERMINAL_CHILD);
	const result = inNewTerminal(command, args);
	assert.equal(result.status, 0, result.stderr);
	const report = terminalReport(result);
	t.diagnostic(`confined child: ${JSON.stringify(report)}`);
	if (process.platform === "darwin") {
		// The profile refuses every terminal device by name.
		assert.deepEqual(report, { "/dev/tty": { open: "EPERM" }, own: { open: "EPERM" }, "/dev/ptmx": { open: "EPERM" } });
	} else {
		// A new session and private devices: /dev/ptmx makes terminals of the confinement's own.
		assert.notEqual(report["/dev/tty"].open, "ok");
		assert.notEqual(report.own.open, "ok");
	}
});

test("control characters printed by confined code reach the caller only in visible notation", (t) => {
	const [command, ...args] = confined(t, NOISY_CHILD);
	const result = spawnSync(process.execPath, callerOf(command, args), { encoding: "utf8" });
	assert.equal(result.status, 0, result.stderr);
	assert.ok(result.stdout.endsWith(`confinement invocation probe: pass\n${NOISE_SHOWN}`), JSON.stringify(result.stdout));
	assert.equal(result.stderr, "\\u{1b}[5n\n");
});

if (process.platform === "darwin") {
	test("the profile denies preference writes", (t) => {
		// A policy query changes nothing. A write to a named domain is never tried: the preference daemon finds the real home
		// by user, whatever HOME says. The write below names a file in a temporary home instead.
		const home = realpathSync(mkdtempSync(join(tmpdir(), "confine-home-")));
		t.after(() => rmSync(home, { recursive: true, force: true }));
		const query = "import ctypes, os; print('policy:', *(ctypes.CDLL(None).sandbox_check(os.getpid(), name, 0) for name in (b'user-preference-write', b'user-preference-read')))";
		const domain = join(home, "Library/Preferences/confine.probe");
		mkdirSync(join(home, "Library/Preferences"), { recursive: true });
		const [command, ...args] = confined(t, `const { spawnSync } = require("node:child_process");
			console.log(spawnSync("python3", ["-c", ${JSON.stringify(query)}], { encoding: "utf8" }).stdout + "write: " + spawnSync("/usr/bin/defaults", ["write", ${JSON.stringify(domain)}, "probe", "1"]).status);`);
		const result = spawnSync(command, args, { encoding: "utf8", env: { ...process.env, HOME: home } });
		// 1 is denied, 0 is allowed: programs still read preferences.
		assert.match(result.stdout, /^policy: 1 0\nwrite: 1$/m, result.stderr);
		assert.equal(existsSync(`${domain}.plist`), false);
	});
}
