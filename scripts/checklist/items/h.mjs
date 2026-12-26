// Section H: install, update, rollback with the built tarballs. Section I: start-up time and memory against the
// upstream build of the pinned commit.
//
// H needs CHECKLIST_TARBALL (version N) and CHECKLIST_TARBALL_NEXT (version N+1), both made by
// scripts/install/pack.mjs. I needs CHECKLIST_ENGINE_ENTRY (this build's bundled entry) and
// CHECKLIST_BASELINE_ENTRY (the bundled entry of an upstream build at the pinned commit).

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BRAND, cleanEnv, newHome, ROOT, run, tempDir, TRIAL_TOP_LAYER, TRIAL_WORK_LAYER, verdict } from "../lib.mjs";

const node = process.execPath;

function sha(path) {
	return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function tarballVersion(path) {
	return /-(\d+\.\d+\.\d+[^/]*)\.tgz$/.exec(path)?.[1];
}

/** Every file under a folder with its modification time. */
function snapshot(dir) {
	const files = new Map();
	const walk = (folder) => {
		for (const entry of readdirSync(folder, { withFileTypes: true })) {
			const path = join(folder, entry.name);
			if (entry.isDirectory()) walk(path);
			else if (entry.isFile()) files.set(path, statSync(path).mtimeMs);
		}
	};
	if (existsSync(dir)) walk(dir);
	return files;
}

/** Installs version N into a new home and returns what the items need. */
async function installed(label) {
	const tarball = process.env.CHECKLIST_TARBALL;
	const next = process.env.CHECKLIST_TARBALL_NEXT;
	if (tarball === undefined || next === undefined || !existsSync(tarball) || !existsSync(next)) {
		throw new Error("CHECKLIST_TARBALL and CHECKLIST_TARBALL_NEXT must name existing tarballs");
	}
	const home = newHome(label);
	const env = cleanEnv({ HOME: home });
	const install = await run(node, ["scripts/install/install.mjs", "--tarball", tarball, "--home", home], { env, timeoutMs: 300_000 });
	const root = join(home, BRAND.configDir);
	const launcher = join(root, "bin", BRAND.command);
	const version = async () => (await run(launcher, ["--version"], { env, cwd: home })).stdout.trim();
	return { tarball, next, home, env, install, root, launcher, version, versionN: tarballVersion(tarball), versionNext: tarballVersion(next) };
}

export const H = {
	H1: {
		title: "install from the tarball into a throwaway home: the command reports the tarball's version; nothing outside changes",
		run: async () => {
			// What must not change: the repository's tracked state and the real home's agent folders.
			const watched = [join(process.env.HOME ?? "", BRAND.configDir), join(process.env.HOME ?? "", ".pi")];
			const before = watched.map((dir) => snapshot(dir));
			const status = await run("git", ["status", "--porcelain"], { cwd: ROOT });
			const setup = await installed("h1");
			const after = watched.map((dir) => snapshot(dir));
			const changed = watched.filter((_, index) => JSON.stringify([...before[index]]) !== JSON.stringify([...after[index]]));
			const statusAfter = await run("git", ["status", "--porcelain"], { cwd: ROOT });
			const reported = await setup.version();
			return verdict(
				{
					"install exits 0": setup.install.code === 0,
					"the installed command reports the tarball's version": reported === setup.versionN && setup.versionN === BRAND.version,
					"the release is under the home's settings folder": existsSync(join(setup.root, "releases", setup.versionN)),
					"0 changed files in the watched folders outside the throwaway home": changed.length === 0,
					"the repository is unchanged": status.stdout === statusAfter.stdout,
					"the throwaway home is outside the real home": !setup.home.startsWith(`${process.env.HOME}/`) && setup.home.startsWith(tmpdir().replace(/\/$/, "")),
				},
				[`reported: ${reported}; tarball: ${setup.tarball}`, setup.install.stderr.trim().slice(-300)],
			);
		},
	},
	H2: {
		title: "update to N+1: the version changes, release N stays, settings and sessions are byte-identical",
		run: async () => {
			const setup = await installed("h2");
			const agent = join(setup.root, "agent");
			mkdirSync(join(agent, "sessions"), { recursive: true });
			const settings = join(agent, "settings.json");
			const session = join(agent, "sessions", "kept.jsonl");
			writeFileSync(settings, '{"theme":"dark"}\n');
			writeFileSync(session, '{"type":"session","version":3,"id":"kept"}\n');
			const before = [sha(settings), sha(session)];
			const update = await run(setup.launcher, ["update", "--from", setup.next], { env: setup.env, cwd: setup.home, timeoutMs: 300_000 });
			const reported = await setup.version();
			return verdict(
				{
					"update exits 0": update.code === 0,
					"the command now reports N+1": reported === setup.versionNext && setup.versionNext !== setup.versionN,
					"the folder of release N is still there": existsSync(join(setup.root, "releases", setup.versionN)),
					"settings and session files are byte-identical": sha(settings) === before[0] && sha(session) === before[1],
				},
				[`${setup.versionN} -> ${reported}`, update.stdout.trim(), update.stderr.trim().slice(-300)],
			);
		},
	},
	H3: {
		title: "one rollback command returns to N; a second one fails with exit code 1 and changes nothing",
		run: async () => {
			const setup = await installed("h3");
			await run(setup.launcher, ["update", "--from", setup.next], { env: setup.env, cwd: setup.home, timeoutMs: 300_000 });
			const updated = await setup.version();
			const rollback = await run(setup.launcher, ["rollback"], { env: setup.env, cwd: setup.home });
			const back = await setup.version();
			const again = await run(setup.launcher, ["rollback"], { env: setup.env, cwd: setup.home });
			const still = await setup.version();
			return verdict(
				{
					"before the rollback the version is N+1": updated === setup.versionNext,
					"rollback exits 0 and the version is N": rollback.code === 0 && back === setup.versionN,
					"a second rollback exits 1 with a message": again.code === 1 && (again.stderr + again.stdout).trim() !== "",
					"after the refused rollback the version is still N": still === setup.versionN,
				},
				[rollback.stdout.trim(), (again.stderr + again.stdout).trim().slice(0, 200)],
			);
		},
	},
	H4: {
		title: "a broken tarball: the update exits 1, the version is unchanged, no half-unpacked folder is left",
		run: async () => {
			const setup = await installed("h4");
			const broken = join(tempDir("h4-broken"), `${BRAND.packageName.replaceAll("/", "-")}-9.9.9.tgz`);
			writeFileSync(broken, readFileSync(setup.next).subarray(0, 4096));
			const update = await run(setup.launcher, ["update", "--from", broken], { env: setup.env, cwd: setup.home, timeoutMs: 120_000 });
			const reported = await setup.version();
			const staging = join(setup.root, "staging");
			const leftovers = existsSync(staging) ? readdirSync(staging) : [];
			return verdict(
				{
					"the update exits 1": update.code === 1,
					"the command still reports N": reported === setup.versionN,
					"only release N exists": JSON.stringify(readdirSync(join(setup.root, "releases"))) === JSON.stringify([setup.versionN]),
					"0 entries left in the staging folder": leftovers.length === 0,
				},
				[(update.stderr + update.stdout).trim().slice(0, 300), `staging: ${leftovers.join(", ") || "(empty)"}`],
			);
		},
	},
};

function median(values) {
	const sorted = [...values].sort((a, b) => a - b);
	return (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.ceil((sorted.length - 1) / 2)]) / 2;
}

/** One run under the system's `time`, giving wall-clock milliseconds and peak resident memory in megabytes. */
async function measure(entry, args, home) {
	const linux = process.platform === "linux";
	const result = await run("/usr/bin/time", [linux ? "-v" : "-l", node, entry, ...args], { env: cleanEnv({ HOME: home }), cwd: home, timeoutMs: 120_000 });
	const peak = linux ? /Maximum resident set size \(kbytes\): (\d+)/.exec(result.stderr) : /(\d+)\s+maximum resident set size/.exec(result.stderr);
	const megabytes = peak === null ? Number.NaN : Number(peak[1]) / (linux ? 1024 : 1024 * 1024);
	return { ms: result.ms, megabytes, code: result.code, stdout: result.stdout };
}

/** Runs both commands alternately `rounds` times (after one warm-up each) and returns the medians. */
async function compare(candidate, baseline, rounds = 10) {
	const samples = { candidate: [], baseline: [] };
	await candidate();
	await baseline();
	for (let round = 0; round < rounds; round++) {
		samples.candidate.push(await candidate());
		samples.baseline.push(await baseline());
	}
	const summary = (list) => ({
		ms: median(list.map((sample) => sample.ms)),
		megabytes: median(list.map((sample) => sample.megabytes)),
		ok: list.every((sample) => sample.code === 0),
		output: list[0].stdout.trim().slice(0, 80),
	});
	return { candidate: summary(samples.candidate), baseline: summary(samples.baseline) };
}

function entries() {
	const candidate = process.env.CHECKLIST_ENGINE_ENTRY;
	const baseline = process.env.CHECKLIST_BASELINE_ENTRY;
	if (candidate === undefined || baseline === undefined || !existsSync(candidate) || !existsSync(baseline)) {
		throw new Error("CHECKLIST_ENGINE_ENTRY and CHECKLIST_BASELINE_ENTRY must name existing bundled entries");
	}
	return { candidate, baseline };
}

const PROVIDER = join(ROOT, "scripts/checklist/perf-provider.ts");
const ANSWER = ["-p", "-e", PROVIDER, "--model", "perf/echo", "--no-session", "hello"];

export const I = {
	I1: {
		title: "`--version` start-up time: the median of 10 is at most 1.10 times upstream's",
		run: async () => {
			const { candidate, baseline } = entries();
			const home = newHome("i1");
			const result = await compare(() => measure(candidate, ["--version"], home), () => measure(baseline, ["--version"], home));
			const ratio = result.candidate.ms / result.baseline.ms;
			return verdict(
				{ "both commands exit 0 every time": result.candidate.ok && result.baseline.ok, "time ratio <= 1.10": ratio <= 1.1 },
				[`this build: ${result.candidate.ms} ms; upstream: ${result.baseline.ms} ms; ratio ${ratio.toFixed(3)}`],
			);
		},
	},
	I2: {
		title: "one answer from a scripted provider with no layers: time and peak memory are at most 1.10 times upstream's",
		run: async () => {
			const { candidate, baseline } = entries();
			const home = newHome("i2");
			const result = await compare(() => measure(candidate, ANSWER, home), () => measure(baseline, ANSWER, home));
			const time = result.candidate.ms / result.baseline.ms;
			const memory = result.candidate.megabytes / result.baseline.megabytes;
			return verdict(
				{
					"both answer every time": result.candidate.ok && result.baseline.ok && result.candidate.output === "perf echo: hello" && result.baseline.output === "perf echo: hello",
					"time ratio <= 1.10": time <= 1.1,
					"peak memory ratio <= 1.10": memory <= 1.1,
				},
				[
					`this build: ${result.candidate.ms} ms, ${result.candidate.megabytes.toFixed(1)} MB; upstream: ${result.baseline.ms} ms, ${result.baseline.megabytes.toFixed(1)} MB`,
					`ratios: time ${time.toFixed(3)}, memory ${memory.toFixed(3)}`,
				],
			);
		},
	},
	I3: {
		title: "mounting the two trial layers adds at most 100 ms and 30 MB to one answer",
		run: async () => {
			const { candidate } = entries();
			const home = newHome("i3");
			const layered = [...ANSWER.slice(0, -1), "--layer", `${TRIAL_WORK_LAYER}:${TRIAL_TOP_LAYER}`, "--trust-layer", "hello"];
			const result = await compare(() => measure(candidate, layered, home), () => measure(candidate, ANSWER, home));
			const addedMs = result.candidate.ms - result.baseline.ms;
			const addedMb = result.candidate.megabytes - result.baseline.megabytes;
			return verdict(
				{
					"both answer every time": result.candidate.ok && result.baseline.ok,
					"added time <= 100 ms": addedMs <= 100,
					"added peak memory <= 30 MB": addedMb <= 30,
				},
				[`with layers: ${result.candidate.ms} ms, ${result.candidate.megabytes.toFixed(1)} MB; without: ${result.baseline.ms} ms, ${result.baseline.megabytes.toFixed(1)} MB`, `added: ${addedMs} ms, ${addedMb.toFixed(1)} MB`],
			);
		},
	},
};
