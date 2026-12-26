// Helpers for the checklist items (docs/CHECKLIST.md): running commands and the engine in a throwaway home with
// secrets and agent variables removed, running test files, and collecting evidence lines.
// Checklist commands execute the developer's trusted working tree and trusted trial layers.

import { spawn } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";

/** Repository root. */
export const ROOT = fileURLToPath(new URL("../../", import.meta.url));
export const CODING_AGENT = join(ROOT, "packages/coding-agent");
export const EXAMPLE_LAYERS = join(ROOT, "examples/layers");
/** The one place names come from. */
export const BRAND = JSON.parse(readFileSync(join(ROOT, "brand.json"), "utf8"));
export const UPSTREAM = JSON.parse(readFileSync(join(ROOT, "UPSTREAM.json"), "utf8"));

const ALLOWED_ENV = /^(?:PATH|HOME|TMPDIR|LANG|LC_ALL|LC_CTYPE|TERM|SHELL|USER|LOGNAME|CHECKLIST_EVIDENCE_DIR|CHECKLIST_ENGINE_ENTRY|CHECKLIST_BASELINE_ENTRY|CHECKLIST_BASELINE_REPORT|CHECKLIST_TARBALL|CHECKLIST_TARBALL_NEXT|ENGINE_REF_DIR|ENGINE_ISO_WRAPPER|TEST_NETWORK|RUSTUP_HOME|CARGO_HOME|NODE_COMPILE_CACHE|BUN_RUNTIME_TRANSPILER_CACHE_PATH)$/;
const temporaryRoots = [];

/** The environment for every child: only runtime and checklist variables, plus explicit `extra`. */
export function cleanEnv(extra = {}) {
	const env = {};
	for (const [name, value] of Object.entries(process.env)) {
		if (value === undefined || !ALLOWED_ENV.test(name)) continue;
		// A wildcard of the allow list never carries a credential along: an item that needs one passes it by name.
		if (/KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL|AUTH/i.test(name)) continue;
		env[name] = value;
	}
	return { ...env, HOME: newHome("env"), ...extra };
}

/** A new empty folder under the system temp folder (outside the real home). Removed by `cleanup()`. */
export function tempDir(label) {
	const dir = mkdtempSync(join(tmpdir(), `checklist-${label}-`));
	temporaryRoots.push(dir);
	return dir;
}

/** A throwaway home folder. */
export function newHome(label) {
	const home = join(tempDir(label), "home");
	mkdirSync(home, { recursive: true });
	return home;
}

/** Removes every folder `tempDir` made. */
export function cleanup() {
	for (const dir of temporaryRoots.splice(0)) rmSync(dir, { recursive: true, force: true });
}

/**
 * Runs a command to the end. Never rejects for a non-zero exit: the caller judges `code`.
 * A command still running after `timeoutMs` is killed with its process group and reported as code 124.
 */
export function run(command, args, options = {}) {
	const { cwd = ROOT, env = cleanEnv({ HOME: newHome("run") }), input, timeoutMs = 120_000 } = options;
	return new Promise((resolve) => {
		const started = Date.now();
		const child = spawn(command, args, { cwd, env, stdio: ["pipe", "pipe", "pipe"], detached: true });
		const stdout = [];
		const stderr = [];
		let timedOut = false;
		const timer = setTimeout(() => {
			timedOut = true;
			try {
				process.kill(-child.pid, "SIGKILL");
			} catch {
				// The group is already gone.
			}
		}, timeoutMs);
		child.stdout.on("data", (chunk) => stdout.push(chunk));
		child.stderr.on("data", (chunk) => stderr.push(chunk));
		child.on("error", (error) => {
			clearTimeout(timer);
			resolve({ code: 127, stdout: "", stderr: String(error), ms: Date.now() - started, pid: child.pid });
		});
		child.on("close", (code, signal) => {
			clearTimeout(timer);
			resolve({
				code: timedOut ? 124 : (code ?? (signal === null ? 1 : 128)),
				stdout: Buffer.concat(stdout).toString("utf8"),
				stderr: Buffer.concat(stderr).toString("utf8"),
				ms: Date.now() - started,
				pid: child.pid,
			});
		});
		if (input !== undefined) child.stdin.write(input);
		child.stdin.end();
	});
}

/**
 * The command line that starts the engine: the built entry when CHECKLIST_ENGINE_ENTRY names one, else the
 * source checkout through the repository's source resolver.
 */
export function engineCommand() {
	const built = process.env.CHECKLIST_ENGINE_ENTRY;
	if (built !== undefined && built !== "") return [process.execPath, built];
	return [
		process.execPath,
		"--import",
		join(CODING_AGENT, "src/experimental/source-resolver.ts"),
		join(CODING_AGENT, "src/cli.ts"),
	];
}

/** Runs the engine with `args` in a throwaway home. `home` defaults to a new one; the result carries it. */
export async function engine(args, options = {}) {
	const home = options.home ?? newHome("engine");
	const [command, ...prefix] = engineCommand();
	const env = cleanEnv({ HOME: home, ...(options.env ?? {}) });
	const result = await run(command, [...prefix, ...args], { ...options, env, cwd: options.cwd ?? home });
	return { ...result, home };
}

/** Folder of the engine's agent data inside a home. */
export function agentDir(home) {
	return join(home, BRAND.configDir, "agent");
}

/** The example layer of a level, found by its manifest (the folder names follow the brand's level names). */
function exampleLayer(level) {
	for (const entry of readdirSync(EXAMPLE_LAYERS, { withFileTypes: true })) {
		const manifest = join(EXAMPLE_LAYERS, entry.name, "layer.json");
		if (entry.isDirectory() && existsSync(manifest) && JSON.parse(readFileSync(manifest, "utf8")).level === level) {
			return join(EXAMPLE_LAYERS, entry.name);
		}
	}
	throw new Error(`no example layer of level ${level}`);
}

/** Paths and manifests of the two example layers: level 1 (work layer) and level 2 (the layer on top of it). */
export const TRIAL_WORK_LAYER = exampleLayer(1);
export const TRIAL_TOP_LAYER = exampleLayer(2);
export const TRIAL_WORK_MANIFEST = JSON.parse(readFileSync(join(TRIAL_WORK_LAYER, "layer.json"), "utf8"));
export const TRIAL_TOP_MANIFEST = JSON.parse(readFileSync(join(TRIAL_TOP_LAYER, "layer.json"), "utf8"));

/** Arguments that mount the trial work layer and select its scripted model. */
export function trialArgs(extraLayers = []) {
	return ["--layer", [TRIAL_WORK_LAYER, ...extraLayers].join(":"), "--trust-layer", "--model", "trial/model-a"];
}

/** Parses the JSON lines of a `--mode json` run. Lines that are not JSON are returned separately. */
export function jsonLines(text) {
	const events = [];
	const other = [];
	for (const line of text.split("\n")) {
		if (line.trim() === "") continue;
		try {
			events.push(JSON.parse(line));
		} catch {
			other.push(line);
		}
	}
	return { events, other };
}

/** Writes a layer folder for a check: its manifest and its entry file source. */
export function writeLayer(dir, manifest, source) {
	mkdirSync(dir, { recursive: true });
	writeFileSync(join(dir, "layer.json"), `${JSON.stringify({ engine: "^1.0.0", version: "1.0.0", level: 1, ...manifest }, null, "\t")}\n`);
	writeFileSync(join(dir, manifest.main ?? "index.ts"), source);
	return dir;
}

/**
 * Runs test files of the coding-agent package and returns counts read from the JSON report.
 * `pattern` limits the run to tests whose full name matches.
 */
/** `isolated: true` runs the files in the package's isolated project (files marked `// vitest: isolated`). */
export async function vitest(files, pattern, options = {}) {
	const report = join(tempDir("vitest"), "report.json");
	const config = options.isolated === true ? ["--config", "vitest.isolated.config.ts"] : [];
	const args = ["vitest", "run", ...config, ...files, "--reporter=json", `--outputFile=${report}`];
	if (pattern !== undefined) args.push("-t", pattern);
	// --no-install: only the vitest installed in this checkout runs; nothing is fetched.
	const result = await run("npx", ["--no-install", ...args], { cwd: CODING_AGENT, timeoutMs: 600_000 });
	let counts = { passed: 0, failed: 0, skipped: 0, total: 0 };
	try {
		const data = JSON.parse(readFileSync(report, "utf8"));
		counts = {
			passed: data.numPassedTests,
			failed: data.numFailedTests,
			skipped: data.numPendingTests + (data.numTodoTests ?? 0),
			total: data.numTotalTests,
		};
	} catch {
		// No report: the run itself failed; `code` says so and the counts stay zero.
	}
	return { code: result.code, ...counts, tail: lastLines(result.stdout + result.stderr, 12) };
}

/**
 * Judges a run of one test file with `node --test --test-reporter=tap`: `ok` only when at least one test ran, all passed and
 * none was skipped. Node counts a file without tests as one passed test named after the file; that is no test.
 */
export function nodeTestSummary(file, result) {
	const count = (name) => Number([...result.stdout.matchAll(new RegExp(`^# ${name} (\\d+)$`, "gm"))].at(-1)?.[1] ?? Number.NaN);
	const fileOnly = [...result.stdout.matchAll(/^# Subtest: (.*)$/gm)].some(([, name]) => name.endsWith(file));
	const tests = fileOnly ? 0 : count("tests");
	const [pass, fail, skipped, cancelled, todo] = ["pass", "fail", "skipped", "cancelled", "todo"].map(count);
	return {
		ok: result.code === 0 && tests >= 1 && pass === tests && fail === 0 && skipped === 0 && cancelled === 0 && todo === 0,
		line: Number.isNaN(tests) ? `${file}: no test summary (exit ${result.code})` : `${file}: tests ${tests}, pass ${pass}, fail ${fail}, skipped ${skipped}`,
	};
}

/** The last `count` lines of a text, without colour codes. */
export function lastLines(text, count) {
	// biome-ignore lint/suspicious/noControlCharactersInRegex: strips terminal colour codes from captured output
	const plain = text.replace(/\u001b\[[0-9;]*m/g, "");
	return plain.trimEnd().split("\n").slice(-count).join("\n");
}

/** Builds a check result from named conditions: passes only when every one is true. */
export function verdict(conditions, lines = []) {
	const failed = Object.entries(conditions).filter(([, ok]) => ok !== true);
	return {
		pass: failed.length === 0,
		lines: [...Object.entries(conditions).map(([name, ok]) => `${ok === true ? "ok  " : "FAIL"} ${name}`), ...lines],
	};
}

/** Runs one prompt in JSON mode with the given layer folders mounted and trusted, on the trial scripted model. */
export async function jsonRun(prompt, layers = [], options = {}) {
	const args = ["--mode", "json", "-p", "--layer", [TRIAL_WORK_LAYER, ...layers].join(":"), "--trust-layer"];
	const result = await engine([...args, "--model", options.model ?? "trial/model-a", ...(options.args ?? []), prompt], options);
	const { events, other } = jsonLines(result.stdout);
	return {
		...result,
		events,
		other,
		status: events.find((event) => event.type === "layer_status")?.layers ?? [],
		layerEvents: events.filter((event) => event.type === "layer_event"),
		diagnostics: events.filter((event) => event.type === "layer_diagnostic"),
		answers: events.filter((event) => event.type === "message_end" && event.message?.role === "assistant").map((event) => event.message),
		toolResults: events.filter((event) => event.type === "message_end" && event.message?.role === "toolResult").map((event) => event.message),
	};
}

/** Text of an assistant or tool-result message. */
export function textOf(message) {
	const content = message?.content;
	if (typeof content === "string") return content;
	return (content ?? []).map((part) => (part.type === "text" ? part.text : "")).join("");
}

/**
 * Starts the engine in RPC mode and talks to it over JSON lines. `waitFor` resolves with the first record
 * (already received or future) that matches, and rejects after `timeoutMs`.
 */
export function rpcSession(args, options = {}) {
	const home = options.home ?? newHome("rpc");
	const [command, ...prefix] = engineCommand();
	const child = spawn(command, [...prefix, "--mode", "rpc", ...args], {
		cwd: options.cwd ?? home,
		env: cleanEnv({ HOME: home, ...(options.env ?? {}) }),
		stdio: ["pipe", "pipe", "pipe"],
	});
	const records = [];
	const waiters = [];
	let buffer = "";
	let stderr = "";
	let seen = 0;
	child.stderr.on("data", (chunk) => {
		stderr += chunk;
	});
	child.stdout.on("data", (chunk) => {
		buffer += chunk;
		for (let end = buffer.indexOf("\n"); end >= 0; end = buffer.indexOf("\n")) {
			const line = buffer.slice(0, end);
			buffer = buffer.slice(end + 1);
			if (line.trim() === "") continue;
			let record;
			try {
				record = JSON.parse(line);
			} catch {
				record = { type: "not_json", line };
			}
			records.push(record);
			for (const waiter of [...waiters]) {
				if (!waiter.predicate(record)) continue;
				waiters.splice(waiters.indexOf(waiter), 1);
				clearTimeout(waiter.timer);
				waiter.resolve(record);
			}
		}
	});
	const exited = new Promise((resolve) => child.on("close", (code) => resolve(code)));
	return {
		home,
		pid: child.pid,
		records,
		stderr: () => stderr,
		send: (object) => child.stdin.write(`${JSON.stringify(object)}\n`),
		/** Only records that arrived after the previous successful wait are considered, so order matters. */
		waitFor: (predicate, timeoutMs = 20_000, what = "a matching record") =>
			new Promise((resolve, reject) => {
				for (let index = seen; index < records.length; index++) {
					if (!predicate(records[index])) continue;
					seen = index + 1;
					resolve(records[index]);
					return;
				}
				const waiter = {
					predicate,
					resolve: (record) => {
						seen = records.indexOf(record) + 1;
						resolve(record);
					},
					timer: setTimeout(() => {
						waiters.splice(waiters.indexOf(waiter), 1);
						// The last records are part of the evidence: they show what arrived instead.
						const recent = records.slice(-8).map((record) => JSON.stringify(record).slice(0, 160));
						reject(new Error(`timed out after ${timeoutMs} ms waiting for ${what}; stderr: ${stderr.slice(-400)}\nlast records:\n${recent.join("\n")}`));
					}, timeoutMs),
				};
				waiters.push(waiter);
			}),
		close: async () => {
			child.stdin.end();
			const timer = setTimeout(() => child.kill("SIGKILL"), 5_000);
			const code = await exited;
			clearTimeout(timer);
			return code;
		},
		kill: (signal = "SIGKILL") => child.kill(signal),
		exited,
	};
}

/** Folder for evidence files. */
export function evidenceDir() {
	const dir = process.env.CHECKLIST_EVIDENCE_DIR ?? join(ROOT, ".evidence");
	if (!isAbsolute(dir)) throw new Error("Evidence directory must be an absolute path");
	mkdirSync(dir, { recursive: true, mode: 0o700 });
	const stat = lstatSync(dir);
	if (!stat.isDirectory() || stat.isSymbolicLink() || (stat.mode & 0o022) !== 0 || (process.getuid && stat.uid !== process.getuid())) throw new Error("Evidence directory must be an owner-controlled directory");
	return dir;
}

/** Replace one evidence file atomically without following an existing destination link. */
export function writeEvidence(name, data) {
	if (!/^[A-Za-z0-9_.-]+$/.test(name)) throw new Error("Invalid evidence filename");
	const directory = evidenceDir();
	const temporary = mkdtempSync(join(directory, ".write-"));
	try {
		const file = join(temporary, "data");
		writeFileSync(file, data, { flag: "wx", mode: 0o600 });
		renameSync(file, join(directory, name));
	} finally { rmSync(temporary, { recursive: true, force: true }); }
}

export { dirname };
