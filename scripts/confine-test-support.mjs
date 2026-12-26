// Shared by confine.test.mjs and confine-terminal.j3test.mjs: a terminal of the test's own, and probes to run confined.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

// Gives a command a new pseudo terminal as its controlling terminal; its own stdio stays on pipes, so no terminal of the
// machine is involved. The command starts only after the new terminal is proven to be the controlling one.
const PTY_HARNESS = `
import fcntl, os, pty, sys, termios
# The parent keeps both ends open: macOS takes the terminal away from the session when its last descriptor closes.
master, slave = pty.openpty()
pid = os.fork()
if pid == 0:
    try:
        os.setsid()
        fcntl.ioctl(slave, termios.TIOCSCTTY, 0)
        if os.tcgetpgrp(slave) != os.getpid(): raise RuntimeError("the new terminal is not the controlling terminal")
        os.environ["TEST_PTY"] = os.ttyname(slave)
        os.dup2(os.open(os.devnull, os.O_RDONLY), 0)
        os.execvp(sys.argv[1], sys.argv[1:])
    except BaseException as error:
        os.write(2, str(error).encode())
        os._exit(126)
_, status = os.waitpid(pid, 0)
sys.exit(os.WEXITSTATUS(status) if os.WIFEXITED(status) else 128 + os.WTERMSIG(status))
`;
export const inNewTerminal = (command, args) => spawnSync("python3", ["-c", PTY_HARNESS, command, ...args], { encoding: "utf8", timeout: 60_000 });

// Opens each device and asks isatty (a read-only attribute query); nothing is written to a device or queued on it.
export const TERMINAL_CHILD = `const fs = require("node:fs");
	const report = {};
	for (const path of ["/dev/tty", process.env.TEST_PTY, "/dev/ptmx"]) {
		try {
			const fd = fs.openSync(path, fs.constants.O_RDONLY | fs.constants.O_NOCTTY);
			report[path === process.env.TEST_PTY ? "own" : path] = { open: "ok", query: require("node:tty").isatty(fd) };
			fs.closeSync(fd);
		} catch (error) { report[path === process.env.TEST_PTY ? "own" : path] = { open: error.code }; }
	}
	console.log("terminal report: " + JSON.stringify(report));`;
export const terminalReport = (result) => JSON.parse(/^terminal report: (.*)$/m.exec(result.stdout)?.[1] ?? assert.fail(result.stdout + result.stderr));

// Arguments for Node that call runInNewSession from a process of its own, so that its output, exit code and death show.
export const callerOf = (command, args, options = {}) => ["--input-type=module", "-e", `import { runInNewSession } from ${JSON.stringify(new URL("./confine.mjs", import.meta.url).href)};
	const stop = new AbortController();
	process.once("SIGTERM", () => stop.abort(new Error("stopped")));
	try { process.exitCode = await runInNewSession(${JSON.stringify(command)}, ${JSON.stringify(args)}, { ...${JSON.stringify(options)}, signal: stop.signal }); }
	catch (error) { console.error(error.message); process.exitCode = 130; }`];

// What foreign code could print: a title change (OSC ... BEL), a cursor position query cut after its ESC, a C1 control,
// a bidi override, a backslash, a two-byte character cut in its middle, a carriage return and an unfinished last line.
export const NOISE = Buffer.from("title \u001b]0;x\u0007 end\nquery \u001b[6n end\nc1 \u009b6n end\nbidi \u202e end\nback\\slash\tcaf\u00e9\r\nlast");
const cuts = [0, NOISE.indexOf("[6n"), NOISE.indexOf("\u00e9") + 1, NOISE.length];
export const NOISE_CHUNKS = cuts.slice(1).map((end, i) => NOISE.subarray(cuts[i], end));
export const NOISE_SHOWN = String.raw`title \u{1b}]0;x\u{7} end
query \u{1b}[6n end
c1 \u{9b}6n end
bidi \u{202e} end
back\\slash` + "\tcaf\u00e9\\u{d}\nlast\n";
export const NOISY_CHILD = `(async () => {
	for (const chunk of ${JSON.stringify(NOISE_CHUNKS.map((part) => part.toString("base64")))}) await new Promise((done) => process.stdout.write(Buffer.from(chunk, "base64"), done));
	process.stderr.write("\\u001b[5n\\n");
})()`;
