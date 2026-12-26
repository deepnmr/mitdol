import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { bubblewrapArguments, confinedCommand, confinementAvailable } from "./confine.mjs";
import { callerOf, inNewTerminal, NOISE, NOISE_SHOWN, NOISY_CHILD, TERMINAL_CHILD, terminalReport } from "./confine-test-support.mjs";

test("the Linux confinement hides session sockets and their variables", () => {
	// The arguments were run on a real Linux host (Ubuntu 24.04, bubblewrap 0.9.0); here their text is pinned.
	const source = readFileSync(new URL("./confine.mjs", import.meta.url), "utf8");
	const branch = source.slice(source.indexOf("export function bubblewrapArguments"), source.indexOf("// Runs as a self-contained"));
	for (const part of ['"--unshare-all"', '"--ro-bind", "/", "/"', '"--tmpfs", "/run"', '"--tmpfs", "/var/run"', '"--tmpfs", "/tmp"', '"DBUS_SESSION_BUS_ADDRESS"', '"XDG_RUNTIME_DIR"', '"SSH_AUTH_SOCK"', '"DOCKER_HOST"', '"--unsetenv"']) assert.ok(branch.includes(part), part);
	// The probe of the same invocation tries the sockets and refuses when a variable is still set.
	for (const part of ["/bus`", "/systemd/private`", '"/var/run/docker.sock"', "session sockets and their variables -> out of reach", '"/var/tmp"']) assert.ok(source.includes(part), part);
});

test("the Linux confinement covers each bound host socket outside the hidden folders", () => {
	// Unit level only: the arguments are built here, not run. Plain files stand in for the sockets.
	const temp = realpathSync(mkdtempSync("/var/tmp/confine-sockets-"));
	try {
		const masked = join(temp, ".config-masked"), agent = join(temp, "agent dir", "agent.sock"), inMasked = join(masked, "s.sock");
		for (const path of [agent, inMasked]) { mkdirSync(join(path, ".."), { recursive: true }); writeFileSync(path, ""); }
		const row = (path) => `0000000000000000: 00000002 00000000 00010000 0001 01 12345${path === "" ? "" : ` ${path}`}\n`;
		const table = "Num       RefCount Protocol Flags    Type St Inode Path\n" + [agent, agent, inMasked, join(temp, "gone.sock"), "/run/user/1/bus", "/tmp/x.sock", "@/abstract", "relative.sock", ""].map(row).join("");
		const args = bubblewrapArguments([], [masked], table);
		const covered = args.flatMap((arg, i) => arg === "--ro-bind" && args[i + 1] === "/dev/null" ? [args[i + 2]] : []);
		assert.deepEqual(covered, [agent]);
		assert.ok(args.indexOf(agent) > args.indexOf(masked));
		assert.equal(args.at(-1), "--");
	} finally { rmSync(temp, { recursive: true, force: true }); }
});

test("on Linux without a working bubblewrap the confinement is unavailable and the refusal stays", () => {
	const code = `Object.defineProperty(process,'platform',{value:'linux'}); const {confinementAvailable,confinedCommand}=await import(${JSON.stringify(new URL("./confine.mjs", import.meta.url).href)}); if(confinementAvailable())throw Error('must be unavailable where bwrap cannot run'); try {confinedCommand(process.execPath,[],{writable:[process.cwd()]});throw Error('did not refuse')}catch(error){if(!/confinement unavailable/.test(error.message))throw error}`;
	const result = spawnSync(process.execPath, ["--input-type=module", "-e", code], { encoding: "utf8" });
	assert.equal(result.status, 0, result.stderr);
	const upstream = readFileSync(new URL("./upstream-sync.mjs", import.meta.url), "utf8");
	assert.match(upstream, /WARNING: --unconfined runs upstream code with the caller's rights/);
});

test("confinement profile denies desktop handover and isolates Linux IPC", () => {
	const source = readFileSync(new URL("./confine.mjs", import.meta.url), "utf8");
	for (const rule of ["(deny appleevent-send)", "(deny job-creation)", "(deny user-preference-write)", "com.apple.coreservices.launchservicesd", "com.apple.lsd.", "com.apple.coreservices.quarantine-resolver", "com.apple.xpc.launchd", "--unshare-all"]) assert.ok(source.includes(rule), rule);
	for (const path of ["/usr/bin/open", "/usr/bin/osascript", "/bin/launchctl", "/usr/bin/automator", "/usr/bin/at", "/usr/bin/crontab", "/usr/bin/batch"]) assert.ok(source.includes(path), path);
});

test("confinement refuses hidden entries of a home whatever their kind and whenever they appear", () => {
	const temp = realpathSync(mkdtempSync(join(tmpdir(), "confine-hidden-")));
	try {
		const writable = join(temp, "clone"), home = join(temp, "home");
		for (const folder of [writable, join(home, ".early-folder"), join(home, ".config")]) mkdirSync(folder, { recursive: true });
		const put = (path) => { mkdirSync(join(home, path, ".."), { recursive: true }); writeFileSync(join(home, path), "fake"); };
		for (const path of [".early-folder/fake", ".early-file", ".aws", ".config/gh", "visible/fake", ".gitconfig", ".config/other/fake"]) put(path);
		symlinkSync(join(home, "visible"), join(home, ".early-link"));
		if (!confinementAvailable()) return;
		const refused = [".early-folder/fake", ".early-file", ".early-link/fake", ".aws", ".config/gh", ".late-folder/fake", ".late-file", ".ssh", ".netrc", ".kube/fake", ".config/gcloud", "Library/Keychains", ".local/share/keyrings"];
		const code = `const fs=require('node:fs');const said={};for(const p of ${JSON.stringify([...refused, ".gitconfig", ".config/other/fake", ".local/share/other"])})try{fs.readFileSync(${JSON.stringify(home)}+'/'+p);said[p]='read'}catch(e){said[p]=e.code}console.log('SAID'+JSON.stringify(said))`;
		const [command, ...args] = confinedCommand(process.execPath, ["-e", code], { writable: [writable], home });
		// After the policy was made: listed names as plain files, and names nobody listed.
		for (const path of [".late-folder/fake", ".late-file", ".ssh", ".netrc", ".kube/fake", ".config/gcloud", "Library/Keychains", ".local/share/keyrings", ".local/share/other"]) put(path);
		const result = spawnSync(command, args, { encoding: "utf8" });
		const said = JSON.parse(/^SAID(.*)$/m.exec(result.stdout)?.[1] ?? assert.fail(result.stderr));
		// bubblewrap masks what exists when the policy is made; what appears later is refused on macOS only.
		for (const path of process.platform === "darwin" ? refused : refused.slice(0, 5)) assert.match(said[path], /^(EPERM|EACCES)$/, path);
		for (const path of [".gitconfig", ".config/other/fake", ".local/share/other"]) assert.equal(said[path], "read", path);
	} finally { rmSync(temp, { recursive: true, force: true }); }
});

test("confinement permits owned writes and denies repository and home writes", () => {
	const temp = mkdtempSync(join(tmpdir(), "confine-test-"));
	try {
		const writable = join(temp, "clone");
		mkdirSync(writable);
		const config = join(temp, "config"), hooks = join(temp, "hooks"), home = join(temp, "home-file");
		writeFileSync(config, "unchanged");
		const fakeHome = join(temp, "fake-home");
		mkdirSync(join(fakeHome, ".ssh"), { recursive: true });
		writeFileSync(join(fakeHome, ".ssh", "fake"), "fake credential");
		if (!confinementAvailable()) {
			assert.throws(() => confinedCommand(process.execPath, ["-e", ""], { writable: [writable] }), /confinement unavailable/i);
			return;
		}
		const code = `const fs=require('node:fs'); fs.writeFileSync(${JSON.stringify(join(writable, "ok"))},'ok'); for(const p of ${JSON.stringify([config, hooks, home])}) { try { fs.writeFileSync(p,'changed'); process.exitCode=1; } catch(e) { if(!['EPERM','EACCES','EROFS'].includes(e.code)) throw e; } } try {fs.readFileSync(${JSON.stringify(join(fakeHome, ".ssh", "fake"))});process.exitCode=1} catch(e) {if(!['EPERM','EACCES'].includes(e.code))throw e}`;
		const [command, ...args] = confinedCommand(process.execPath, ["-e", code], { writable: [writable], home: fakeHome });
		const result = spawnSync(command, args, { encoding: "utf8" });
		assert.equal(result.status, 0, result.stderr);
		assert.deepEqual(result.stdout.trim().split("\n"), [
			"confinement probe: write outside the clone -> failed",
			"confinement probe: outside network -> failed",
			"confinement probe: read of a credential folder -> failed",
			"confinement probe: terminal device open -> failed",
			...(process.platform === "darwin" ? ["/usr/bin/open", "/usr/bin/osascript", "/bin/launchctl"].map(path => `confinement probe: desktop handover ${path} -> failed`) : []),
			"confinement invocation probe: pass",
		]);
		assert.equal(readFileSync(config, "utf8"), "unchanged");
		assert.equal(existsSync(hooks), false);
		assert.equal(existsSync(home), false);
		assert.equal(readFileSync(join(writable, "ok"), "utf8"), "ok");
		// A private Linux network namespace can have its own loopback, but no outside route.
		const networkTest = process.platform === "linux"
			? "const interfaces = require('node:os').networkInterfaces(); if (Object.values(interfaces).flat().some(address => !address.internal)) process.exitCode = 1;"
			: "const net=require('node:net');const s=net.createServer();s.on('error',e=>process.exit(['EPERM','EACCES'].includes(e.code)?0:1));s.listen(0,'127.0.0.1',()=>{s.close();process.exitCode=1});";
		const [networkCommand, ...networkArgs] = confinedCommand(process.execPath, ["-e", networkTest], { writable: [writable], home: fakeHome });
		const network = spawnSync(networkCommand, networkArgs, { encoding: "utf8", timeout: 10000 });
		assert.equal(network.status, 0, network.stderr);
		const [invalidCommand, ...invalidArgs] = confinedCommand(process.execPath, ["-e", `require('node:fs').writeFileSync(${JSON.stringify(join(writable, "must-not-run"))},'ran')`], { writable: [writable, temp], home: fakeHome });
		const invalid = spawnSync(invalidCommand, invalidArgs, { encoding: "utf8" });
		assert.equal(invalid.status, 125);
		assert.match(invalid.stderr, /Confinement invocation probe failed/);
		assert.equal(existsSync(join(writable, "must-not-run")), false);
	} finally { rmSync(temp, { recursive: true, force: true }); }
});

test("NOT RUN HERE: scripts/confine-terminal.j3test.mjs (terminal, output and preference tests in the real sandbox) runs in checklist item J3, the only place allowed to start a nested sandbox", () => {
	assert.ok(existsSync(new URL("./confine-terminal.j3test.mjs", import.meta.url)));
	assert.match(readFileSync(new URL("./checklist/items/j.mjs", import.meta.url), "utf8"), /"scripts\/confine-terminal\.j3test\.mjs"/);
});

test("a new session has no controlling terminal, even without the sandbox profile", () => {
	const result = inNewTerminal(process.execPath, callerOf(process.execPath, ["-e", TERMINAL_CHILD]));
	assert.equal(result.status, 0, result.stderr);
	assert.deepEqual(terminalReport(result)["/dev/tty"], { open: "ENXIO" });
});

test("a new session passes both outputs and the exit code on", () => {
	const result = spawnSync(process.execPath, callerOf(process.execPath, ["-e", "console.log('to stdout'); console.error('to stderr'); process.exitCode = 7;"]), { encoding: "utf8" });
	assert.deepEqual([result.status, result.stdout, result.stderr], [7, "to stdout\n", "to stderr\n"]);
});

test("control characters are shown in visible notation; the raw output goes only to the log the caller names", () => {
	const temp = mkdtempSync(join(tmpdir(), "confine-log-"));
	try {
		const rawLog = join(temp, "raw.log");
		const run = () => spawnSync(process.execPath, callerOf(process.execPath, ["-e", NOISY_CHILD], { rawLog }), { encoding: "utf8" });
		const result = run();
		assert.deepEqual([result.status, result.stdout, result.stderr], [0, NOISE_SHOWN, "\\u{1b}[5n\n"]);
		const raw = readFileSync(rawLog), query = Buffer.from("\u001b[5n\n");
		// Both outputs share the log, each in its own order.
		const at = raw.indexOf(query);
		assert.deepEqual(Buffer.concat([raw.subarray(0, at), raw.subarray(at + query.length)]), NOISE);
		assert.equal(statSync(rawLog).mode & 0o777, 0o600);
		// An existing file is never written to.
		const again = run();
		assert.equal(again.status, 130);
		assert.match(again.stderr, /EEXIST/);
		assert.deepEqual(readFileSync(rawLog), raw);
	} finally { rmSync(temp, { recursive: true, force: true }); }
});

for (const signal of ["SIGTERM", "SIGKILL"]) {
	test(`a caller stopped by ${signal} leaves no process of the confined group`, async () => {
		const temp = mkdtempSync(join(tmpdir(), "confine-stop-"));
		const pids = [];
		let reader;
		try {
			const writable = join(temp, "clone"), alive = join(writable, "alive");
			mkdirSync(writable);
			assert.equal(spawnSync("mkfifo", [alive]).status, 0);
			// The child and its own child keep the pipe open: the reader ends exactly when both are gone.
			const hang = "process.stdout.write(process.pid + '\\n'); setInterval(() => {}, 1000);";
			const child = `const out = require("node:fs").openSync(${JSON.stringify(alive)}, "w");
				require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(hang)}], { stdio: ["ignore", out, "inherit"] });
				require("node:fs").writeSync(out, process.pid + "\\n");
				setInterval(() => {}, 1000);`;
			const [command, ...args] = confinementAvailable()
				? confinedCommand(process.execPath, ["-e", child], { writable: [writable] })
				: [process.execPath, "-e", child];
			const deadline = AbortSignal.timeout(30_000);
			reader = spawn("cat", [alive], { stdio: ["ignore", "pipe", "inherit"] });
			const gone = once(reader, "close", { signal: deadline });
			gone.catch(() => {});
			const wrapper = spawn(process.execPath, callerOf(command, args), { stdio: "ignore" });
			const stopped = once(wrapper, "close", { signal: deadline });
			stopped.catch(() => {});
			let text = "";
			while (text.split("\n").length < 3) text += (await once(reader.stdout, "data", { signal: deadline }))[0];
			pids.push(...text.trim().split("\n").map(Number));
			wrapper.kill(signal);
			assert.deepEqual(await stopped, signal === "SIGTERM" ? [130, null] : [null, "SIGKILL"]);
			await gone;
			pids.length = 0;
		} finally {
			for (const pid of pids) try { process.kill(pid, "SIGKILL"); } catch (error) { if (error.code !== "ESRCH") throw error; }
			reader?.kill();
			rmSync(temp, { recursive: true, force: true });
		}
	});
}
