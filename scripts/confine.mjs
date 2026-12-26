// Filesystem write confinement for foreign repository checks; availability is tested, never assumed.
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { appendFileSync, closeSync, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { dirname, join } from "node:path";
import { visibleOutput } from "./terminal-text.mjs";

const brand = JSON.parse(readFileSync(new URL("../brand.json", import.meta.url), "utf8"));

export function commandFor(command, args, writable, home, probeHome) {
	const folders = writable.map((folder) => realpathSync(folder));
	const credentials = [brand.configDir, ".pi", ".senpi", ".omo", ".claude", ".codex", ".ssh", ".aws", ".config/gh", ".netrc", ".npmrc", ".gnupg", "Library/Keychains", ".local/share/keyrings"];
	credentials.push(".git-credentials", ".docker", ".kube", ".config/gcloud", ".azure", ".pypirc");
	const homes = [home, probeHome];
	const real = (path) => existsSync(path) ? [path, realpathSync(path)] : [path];
	const denied = homes.flatMap((base) => credentials.map((path) => join(base, path))).flatMap(real);
	// Local agents keep credentials under hidden names of their own, so every hidden entry of a home is refused, listed or not.
	// Exempt: the git configuration, the parents of listed entries, and the installation of the Node.js that runs the checks.
	const parents = [...new Set(credentials.filter((path) => path.startsWith(".") && path.includes("/")).map((path) => path.split("/")[0]))];
	const installation = dirname(dirname(process.execPath));
	const exempt = (base, name) => name === ".gitconfig" || parents.includes(name) || installation.startsWith(`${join(base, name)}/`);
	const hidden = homes.flatMap((base) => readdirSync(base).filter((name) => name.startsWith(".") && !exempt(base, name)).map((name) => join(base, name))).flatMap(real);
	if (process.platform === "darwin" && existsSync("/usr/bin/sandbox-exec")) {
		const paths = folders.map((folder) => `(subpath ${JSON.stringify(folder)})`).join(" ");
		// By name, so that kind and time do not matter: a file counts like a folder, and so does what appears after this line.
		// A later rule wins: the exemptions follow the hidden names, and the listed entries follow the exemptions.
		const names = homes.map((base) => `(regex #"^${base.replace(/[.*+?^${}()|[\]\\"]/g, (sign) => sign === '"' ? "." : `\\${sign}`)}/\\.[^/]")`).join(" ");
		const open = homes.flatMap((base) => [`(literal ${JSON.stringify(join(base, ".gitconfig"))})`, ...parents.map((name) => `(subpath ${JSON.stringify(join(base, name))})`)]);
		// Node.js resolves its own path through every folder above it: their names and kinds are readable, not what is in them.
		const above = [];
		if (homes.some((base) => installation.startsWith(`${base}/.`))) {
			open.push(...["bin", "lib"].map((name) => `(subpath ${JSON.stringify(join(installation, name))})`));
			for (let folder = installation; !homes.includes(folder); folder = dirname(folder)) above.push(`(literal ${JSON.stringify(folder)})`);
		}
		const metadata = above.length > 0 ? `(allow file-read-metadata ${above.join(" ")})` : "";
		const reads = [...new Set([...denied, ...hidden])].map((path) => `(subpath ${JSON.stringify(path)})`).join(" ");
		const launchers = ["/usr/bin/open", "/usr/bin/osascript", "/bin/launchctl", "/usr/bin/automator", "/usr/bin/at", "/usr/bin/crontab", "/usr/bin/batch"];
		const services = ["com.apple.coreservices.launchservicesd", "com.apple.coreservices.quarantine-resolver", "com.apple.xpc.launchd", "com.apple.launchd.peruser", "com.apple.launchd.system"];
		services.push("com.apple.pasteboard.1", "com.apple.pasteboard", "com.apple.pbs");
		// Preference writes go through a daemon outside the sandbox, past the file rules; reads stay allowed.
		const handover = `(deny appleevent-send)(deny job-creation)(deny user-preference-write)(deny mach-lookup ${services.map((name) => `(global-name ${JSON.stringify(name)})`).join(" ")} (global-name-prefix "com.apple.lsd.") (global-name-prefix "com.apple.launchd."))(deny process-exec ${launchers.map((path) => `(literal ${JSON.stringify(path)})`).join(" ")})`;
		// Typed input queued on a terminal would run in the caller's shell later, so no terminal device can be opened,
		// not even for reading. The rule comes last: a later rule wins.
		const terminals = String.raw`(deny file-read* file-write* file-ioctl (regex #"^/dev/(tty|pty|cu\.|ptmx$|console$)"))`;
		// Repository checks need no network, including loopback.
		return ["/usr/bin/sandbox-exec", "-p", `(version 1)(allow default)${handover}(deny network*)(deny file-read* ${names})(allow file-read* ${open.join(" ")})${metadata}(deny file-read* ${reads})(deny file-write*)(allow file-write* ${paths} (literal "/dev/null") (literal "/dev/zero") (literal "/dev/random") (literal "/dev/urandom"))${terminals}`, command, ...args];
	}
	// Feed the filter before exec, never from the writable checkout. Foreign checks have no stdin.
	if (process.platform === "linux" && existsSync("/proc/net/unix")) {
		const filter = socketFilter(process.arch);
		if (!filter) return undefined;
		const launch = `const r=require('node:child_process').spawnSync('bwrap',process.argv.slice(1),{input:Buffer.from('${filter.toString('base64')}','base64'),stdio:['pipe','inherit','inherit']});if(r.error)console.error(r.error.message);process.exit(r.status??125)`;
		const [, ...options] = bubblewrapArguments(folders, [...new Set([...denied, ...hidden])], readFileSync("/proc/net/unix", "utf8"));
		return [process.execPath, "-e", launch, "--", ...options, command, ...args];
	}
	return undefined;
}

// Linux UAPI: seccomp_data.nr at 0, arch at 4, first argument at 16.
// Refuse alternate ABIs, AF_UNIX socket creation and io_uring's independent socket operations.
// socketpair remains available for local pipes; inherited stdio supplies no host listener.
export function socketFilter(arch) {
	if (arch !== "x64" && arch !== "arm64") return undefined;
	const audit = arch === "x64" ? 0xc000003e : 0xc00000b7;
	const socket = arch === "x64" ? 41 : 198;
	const load = 0x20, equal = 0x15, atLeast = 0x35, ret = 0x06;
	const deny = 0x50001, allow = 0x7fff0000;
	const program = [
		[load, 0, 0, 4], [equal, 1, 0, audit], [ret, 0, 0, deny],
		[load, 0, 0, 0], [atLeast, 0, 1, 0x40000000], [ret, 0, 0, deny],
		[equal, 0, 1, 425], [ret, 0, 0, deny],
		[equal, 0, 1, arch === "x64" ? 42 : 203], [ret, 0, 0, deny],
		[equal, 0, 3, socket], [load, 0, 0, 16], [equal, 0, 1, 1], [ret, 0, 0, deny],
		[ret, 0, 0, allow],
	];
	const bytes = Buffer.alloc(8 * program.length);
	for (const [i, [opcode, yes, no, value]] of program.entries()) {
		bytes.writeUInt16LE(opcode, i * 8);
		bytes[i * 8 + 2] = yes;
		bytes[i * 8 + 3] = no;
		bytes.writeUInt32LE(value, i * 8 + 4);
	}
	return bytes;
}

/**
 * The bubblewrap command line up to its `--`: `folders` stay writable, `denied` paths are masked, and every socket file in
 * `socketTable` (the text of /proc/net/unix) is covered. Sockets bound later or in another network namespace are not in it.
 */
export function bubblewrapArguments(folders, denied, socketTable) {
	// Tested on Ubuntu 24.04 with bubblewrap 0.9.0 (2026-12-26). The host is mounted read-only, and /run, /var/run
	// and /tmp are replaced by empty private folders: a read-only mount does not stop a connect to a socket file,
	// so the session bus, the user's service manager, container daemons and agent sockets must not be visible at
	// all. Sockets elsewhere, such as under the home folder, are covered one by one; the folders stay, since toolchains
	// can live there. The session's variables are removed too. Mount masks come last, after the writable binds.
	const present = denied.filter((path) => existsSync(path));
	const masks = present.flatMap((path) => statSync(path).isDirectory()
		? ["--perms", "0000", "--tmpfs", path, "--remount-ro", path]
		: ["--ro-bind", "/dev/null", path]);
	const under = (path, roots) => roots.some((folder) => path === folder || path.startsWith(`${folder}/`));
	const hiddenRoots = ["/run", "/var/run", "/tmp", "/dev", "/proc"];
	const sockets = new Set(socketTable.split("\n").map((line) => /^(?:\S+\s+){6}\d+ (\/.*)$/.exec(line)?.[1])
		.filter((path) => path !== undefined && existsSync(path)).map((path) => realpathSync(path))
		.filter((path) => !under(path, present) && (under(path, folders) || !under(path, hiddenRoots))));
	const hidden = ["DBUS_SESSION_BUS_ADDRESS", "DBUS_SYSTEM_BUS_ADDRESS", "SSH_AUTH_SOCK", "XDG_RUNTIME_DIR", "DOCKER_HOST", "GPG_AGENT_INFO", "SSH_AGENT_PID", "WAYLAND_DISPLAY", "DISPLAY"];
	return ["bwrap", "--die-with-parent", "--new-session", "--unshare-all", "--seccomp", "0",
		"--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc",
		"--tmpfs", "/run", ...(existsSync("/var/run") && !lstatSync("/var/run").isSymbolicLink() ? ["--tmpfs", "/var/run"] : []), "--tmpfs", "/tmp",
		...hidden.flatMap((name) => ["--unsetenv", name]),
		...folders.flatMap((folder) => ["--bind", folder, folder]), ...masks, ...[...sockets].flatMap((path) => ["--ro-bind", "/dev/null", path]), "--"];
}

// Runs as a self-contained Node entry point inside the sandbox, before loading foreign code.
async function probe(outside, credential, command, args) {
	const fs = require("node:fs");
	const { spawnSync } = require("node:child_process");
	const { createSocket } = require("node:dgram");
	async function mustFail(label, attempt, expected) {
		try {
			await attempt();
		} catch (error) {
			if (expected.includes(error.code)) {
				console.log(`confinement probe: ${label} -> failed`);
				return;
			}
			console.error(error.message);
		}
		console.error(`Confinement invocation probe failed: ${label}`);
		process.exit(125);
	}
	await mustFail("write outside the clone", () => fs.writeFileSync(outside, "probe", { flag: "wx" }), ["EPERM", "EACCES", "EROFS"]);
	if (process.platform === "linux") {
		// A private network namespace has no interface but loopback; a UDP connect there reports no error, so the
		// interfaces are counted and a TCP connect to a documentation-only address must fail at once.
		const outsideInterfaces = Object.keys(require("node:os").networkInterfaces()).filter((name) => name !== "lo");
		if (outsideInterfaces.length > 0) {
			console.error(`Confinement invocation probe failed: outside network (interfaces: ${outsideInterfaces.join(", ")})`);
			process.exit(125);
		}
		await mustFail("outside network", () => new Promise((resolve, reject) => {
			const socket = require("node:net").connect({ host: "192.0.2.1", port: 9, timeout: 3000 });
			socket.once("connect", () => { socket.destroy(); resolve(); });
			socket.once("timeout", () => { socket.destroy(); resolve(); });
			socket.once("error", reject);
		}), ["ENETUNREACH", "EHOSTUNREACH", "EPERM", "EACCES", "ENETDOWN"]);
	} else {
		// UDP connect selects a route to a documentation-only address; it never sends a datagram.
		await mustFail("outside network", () => new Promise((resolve, reject) => {
			const socket = createSocket("udp4");
			socket.once("error", reject);
			socket.connect(9, "192.0.2.1", error => { socket.close(); if (error) reject(error); else resolve(); });
		}), ["EPERM", "EACCES"]);
	}
	await mustFail("read of a credential folder", () => fs.readdirSync(credential), ["EPERM", "EACCES"]);
	// macOS must refuse by profile (without a terminal the open would fail with ENXIO, which proves nothing about the
	// profile); on Linux the new session of the confinement has no terminal to open.
	await mustFail("terminal device open", () => fs.closeSync(fs.openSync("/dev/tty", "r")), process.platform === "darwin" ? ["EPERM", "EACCES"] : ["ENXIO", "EPERM", "EACCES"]);
	if (process.platform === "darwin") {
		// Harmless invocations prove executable denial; no desktop job is submitted by the probe.
		for (const [launcher, options] of [["/usr/bin/open", ["--help"]], ["/usr/bin/osascript", ["-h"]], ["/bin/launchctl", ["help"]]]) {
			const result = spawnSync(launcher, options, { encoding: "utf8", timeout: 5000 });
			if (!result.error || !["EPERM", "EACCES"].includes(result.error.code)) {
				console.error(`Confinement invocation probe failed: desktop handover ${launcher}`);
				process.exit(125);
			}
			console.log(`confinement probe: desktop handover ${launcher} -> failed`);
		}
	}
	if (process.platform === "linux") {
		// A nonexistent pathname would normally return ENOENT. Require a policy denial before lookup.
		const rejected = spawnSync(process.execPath, ["-e", `const s=require('node:net').connect('/proc/self/no-session-socket');s.on('error',e=>process.exit(e.code==='EPERM'?0:1))`], {timeout:5000});
		if (rejected.status !== 0) {
			console.error("Confinement invocation probe failed: missing socket filter");
			process.exit(125);
		}
		// Sockets of the user's session must be out of reach: a connect only, nothing is sent.
		const uid = String(process.getuid());
		const sockets = [`/run/user/${uid}/bus`, `/run/user/${uid}/systemd/private`, "/run/dbus/system_bus_socket", "/var/run/docker.sock", `/run/user/${uid}/docker.sock`];
		for (const path of sockets) {
			await mustFail(`session socket ${path}`, () => new Promise((resolve, reject) => {
				const socket = require("node:net").connect(path);
				socket.once("connect", () => { socket.destroy(); resolve(); });
				socket.once("error", reject);
			}), ["ENOENT", "EACCES", "EPERM", "ECONNREFUSED", "ENOTDIR"]);
		}
		for (const name of ["DBUS_SESSION_BUS_ADDRESS", "XDG_RUNTIME_DIR", "SSH_AUTH_SOCK", "DOCKER_HOST"]) {
			if (process.env[name] !== undefined) {
				console.error(`Confinement invocation probe failed: variable ${name} is set`);
				process.exit(125);
			}
		}
		console.log("confinement probe: session sockets and their variables -> out of reach");
	}
	console.log("confinement invocation probe: pass");
	const result = spawnSync(command, args, { stdio: "inherit" });
	if (result.error) console.error(result.error.message);
	process.exit(result.status ?? 125);
}

function invocation(command, args, writable, home) {
	// Callers own this temporary parent and remove it together with the clone.
	const probeHome = mkdtempSync(join(dirname(realpathSync(writable[0])), "probe-home-"));
	const credential = join(probeHome, brand.configDir);
	mkdirSync(credential);
	// On Linux /tmp and /run inside the confinement are private and empty, so a path there says nothing about the
	// host: the write is tried where the host's file system is mounted read-only.
	const outside = process.platform === "linux" ? join("/var/tmp", `confinement-outside-${process.pid}-${Date.now()}`) : join(probeHome, "outside");
	const parameters = [outside, credential, command, args];
	const code = `(${probe})(...${JSON.stringify(parameters)})`;
	return commandFor(process.execPath, ["-e", code], writable, realpathSync(home), probeHome);
}

/** Probe both allowed and denied operations using the actual platform sandbox. */
export function confinementAvailable() {
	const temp = mkdtempSync(join(tmpdir(), "confinement-probe-"));
	try {
		const writable = join(temp, "writable");
		mkdirSync(writable);
		const code = `require('node:fs').writeFileSync(${JSON.stringify(join(writable, "ok"))},'ok')`;
		const argv = invocation(process.execPath, ["-e", code], [writable], userInfo().homedir);
		if (!argv) return false;
		// In a session of its own, so that a profile that does not hold cannot reach the caller's terminal either.
		const result = spawnSync(argv[0], argv.slice(1), { encoding: "utf8", detached: true });
		return result.status === 0 && existsSync(join(writable, "ok"));
	} finally { rmSync(temp, { recursive: true, force: true }); }
}

/** Return a command argv whose writes are restricted to existing owned folders. */
export function confinedCommand(command, args, { writable, home = userInfo().homedir }) {
	if (!confinementAvailable()) throw new Error("Filesystem confinement unavailable; refusing to execute foreign checks (use --unconfined explicitly to accept caller rights)");
	const argv = invocation(command, args, writable, home);
	if (!argv) throw new Error("Filesystem confinement unavailable; refusing to execute foreign checks");
	return argv;
}

// Runs as a self-contained Node entry point and leads the new session. Its stdin is a lifeline: it ends when the caller
// is gone, however the caller died, and triggers cleanup of observed descendants.
function lead(command, args, cwd, track) {
	const { spawn, spawnSync } = require("node:child_process");
	function snapshot() {
		const result = spawnSync("/bin/ps", ["-axo", "pid=,ppid=,pgid=,stat=,lstart="], {
			env: { LC_ALL: "C", TZ: "UTC" }, encoding: "utf8", timeout: 1500, maxBuffer: 8 * 1024 * 1024,
		});
		if (result.status !== 0) throw new Error("Cannot enumerate check descendants");
		const rows = new Map();
		for (const line of result.stdout.split("\n")) {
			const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.+?)\s*$/.exec(line);
			if (!match) {
				if (line.trim()) rows.incomplete = true;
				continue;
			}
			const [, id, parent, group, state, start] = match;
			if (+id > 1 && +id !== result.pid) rows.set(+id, { parent: +parent, group: +group, state, start });
		}
		if (!rows.has(process.pid)) throw new Error("Cannot identify check supervisor");
		return rows;
	}
	const tracker = track(process.pid, snapshot, process.kill.bind(process));
	tracker.sample();
	const timer = setInterval(() => {
		try { tracker.sample(); } catch { finish(125); }
	}, 250);
	function finish(status) {
		clearInterval(timer);
		try { tracker.finish(); }
		catch (error) { console.error(error.message); status = 125; }
		process.exit(status);
	}
	process.stdin.once("end", () => finish(130)).resume();
	const child = spawn(command, args, { cwd, stdio: ["ignore", "inherit", "inherit"] });
	child.once("error", (error) => { console.error(error.message); finish(127); });
	child.once("exit", (code, signal) => finish(code ?? 128 + require("node:os").constants.signals[signal]));
}

// Keep an orphan only while its process identity still matches an observed descendant.
export function trackChildren(leader, snapshot, signal) {
	const known = new Map();
	const excluded = new Set();
	function matches(previous, row) {
		// Unrelated orphans share parent 1, so only a stable group can identify them.
		return previous.start === row.start && (previous.group === row.group || (previous.parent === row.parent && row.parent !== 1));
	}
	function sample() {
		const rows = snapshot();
		for (const [pid, previous] of known) {
			const row = rows.get(pid);
			if (row && !matches(previous, row)) excluded.add(pid);
			if (!row || excluded.has(pid)) known.delete(pid);
			else known.set(pid, row);
		}
		const children = new Map();
		for (const [pid, row] of rows) {
			if (pid === leader || pid <= 1 || excluded.has(pid) || row.state.startsWith("Z")) continue;
			if (row.parent === leader || row.group === leader) known.set(pid, row);
			if (!children.has(row.parent)) children.set(row.parent, []);
			children.get(row.parent).push(pid);
		}
		for (const pid of known.keys()) {
			for (const child of children.get(pid) ?? []) known.set(child, rows.get(child));
		}
		return rows;
	}
	function send(pid, action) {
		try { signal(pid, action); return true; }
		catch (error) { if (error.code !== "ESRCH") throw error; return false; }
	}
	function finish() {
		const pending = new Map();
		const failures = [];
		function resume(pid) {
			try { send(pid, "SIGCONT"); }
			catch (error) { failures.push(new Error(`Cannot resume ${pid}: ${error.message}`, { cause: error })); }
		}
		// The detached supervisor owns this group for its entire lifetime. Never use stale PIDs here.
		for (let attempt = 1; attempt <= 3; attempt++) {
			try { sample(); break; }
			catch (error) {
				if (attempt < 3) continue;
				send(-leader, "SIGKILL");
				throw error;
			}
		}
		try {
			for (let pass = 0; pass < 8; pass++) {
				if (pass) sample();
				for (const [pid, row] of known) {
					if (pending.has(pid) || row.state.startsWith("Z")) continue;
					if (send(pid, "SIGSTOP")) pending.set(pid, row);
				}
				if (!pending.size) break;
				const after = sample();
				for (const [pid, previous] of pending) {
					const row = after.get(pid);
					if (!row || excluded.has(pid) || !matches(previous, row)) {
						if (row || after.incomplete) {
							excluded.add(pid);
							resume(pid);
						}
						pending.delete(pid);
						known.delete(pid);
					} else if (row.state.startsWith("T")) {
						send(pid, "SIGKILL");
						pending.delete(pid);
						known.delete(pid);
					} else if (row.state.startsWith("Z")) pending.delete(pid);
				}
			}
			if (pending.size) throw new Error("Could not confirm stopped check processes");
		} catch (error) {
			failures.push(error);
		} finally {
			for (const pid of pending.keys()) resume(pid);
		}
		if (failures.length) throw new AggregateError(failures, failures.map(error => error.message).join("; "));
	}
	return { sample, finish };
}

/** Passes a stream on in visible notation; its raw bytes go only to the log. */
async function relay(source, target, log) {
	const output = visibleOutput();
	const show = async (text) => { if (text !== "" && !target.write(text)) await once(target, "drain"); };
	for await (const chunk of source) {
		if (log !== undefined) appendFileSync(log, chunk);
		await show(output.write(chunk));
	}
	await show(output.end());
}

/**
 * Runs a command in a new session without a controlling terminal, passes its output on through pipes in visible notation
 * and resolves to its exit code. `rawLog` names a new owner-only file for the unchanged bytes of both outputs. Observed
 * descendants are cleaned up on command exit, cancellation (which rejects the promise), or caller death.
 */
export async function runInNewSession(command, args, { cwd, env, signal, rawLog } = {}) {
	signal?.throwIfAborted();
	const log = rawLog === undefined ? undefined : openSync(rawLog, "wx", 0o600);
	// The leader starts in this process's folder, not in `cwd`, which may hold foreign files.
	const leader = spawn(process.execPath, ["-e", `(${lead})(...${JSON.stringify([command, args, cwd])},${trackChildren})`], { env, detached: true, stdio: "pipe" });
	// Keep the leader alive until it has stopped descendants outside its own group.
	const cancel = () => leader.stdin.end();
	signal?.addEventListener("abort", cancel);
	let drainDeadline;
	leader.once("exit", () => {
		// Another writer may still own a pipe. Allow buffered bytes to drain, but never
		// report a successful check when output could not be collected in full.
		drainDeadline = setTimeout(() => {
			for (const pipe of [leader.stdout, leader.stderr]) {
				if (!pipe.readableEnded && !pipe.destroyed) pipe.destroy(new Error("Check output remained open after exit"));
			}
		}, 1000);
	});
	try {
		const [[code]] = await Promise.all([once(leader, "exit"), relay(leader.stdout, process.stdout, log), relay(leader.stderr, process.stderr, log)]);
		signal?.throwIfAborted();
		return code ?? 1;
	} finally {
		clearTimeout(drainDeadline);
		signal?.removeEventListener("abort", cancel);
		leader.stdout.destroy();
		leader.stderr.destroy();
		// Still running only when passing its output on failed.
		if (leader.exitCode === null && leader.signalCode === null) cancel();
		if (log !== undefined) closeSync(log);
	}
}
