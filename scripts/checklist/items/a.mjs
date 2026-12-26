// Section A: names in one place, and isolation of the engine's files and environment.

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { agentDir, BRAND, engine, newHome, ROOT, run, tempDir, trialArgs, verdict } from "../lib.mjs";

const node = process.execPath;

/** Every file under a folder with its modification time, for before/after comparison. */
function snapshot(dir) {
	const files = new Map();
	const walk = (folder) => {
		for (const entry of readdirSync(folder, { withFileTypes: true })) {
			const path = join(folder, entry.name);
			files.set(path, statSync(path).mtimeMs);
			if (entry.isDirectory()) walk(path);
		}
	};
	if (existsSync(dir)) walk(dir);
	return files;
}

function changed(before, after) {
	const paths = [];
	for (const [path, time] of after) if (before.get(path) !== time) paths.push(path);
	for (const path of before.keys()) if (!after.has(path)) paths.push(path);
	return paths;
}

const BAIT_FOLDERS = [".pi", ".senpi", ".omo", ".other-agent"];

export const A = {
	A1: {
		title: "names are defined in brand.json only; generated files are in sync",
		run: async () => {
			const result = await run(node, ["scripts/brand.mjs", "--check"]);
			return verdict({ "brand.mjs --check exits 0": result.code === 0 }, [result.stdout.trim(), result.stderr.trim()]);
		},
	},
	A2: {
		title: "no name literal in engine source",
		run: async () => {
			const result = await run(node, ["scripts/brand-scan.mjs"]);
			const hits = (result.stdout + result.stderr).split("\n").filter((line) => /:\d+:/.test(line));
			return verdict({ "brand-scan exits 0": result.code === 0, "0 offending lines": hits.length === 0 }, hits.slice(0, 20));
		},
	},
	A3: {
		title: "rename rehearsal: one file edited, one command, new name works",
		run: async () => {
			const result = await run(node, ["scripts/brand-rehearse.mjs"], { timeoutMs: 300_000 });
			const lines = result.stdout.split("\n").filter((line) => /^(PASS|FAIL)/.test(line));
			return verdict(
				{
					"rehearsal exits 0": result.code === 0,
					"no FAIL line": !lines.some((line) => line.startsWith("FAIL")),
					"at least 9 PASS lines": lines.filter((line) => line.startsWith("PASS")).length >= 9,
				},
				lines,
			);
		},
	},
	A4: {
		title: "bait folders of other agents untouched; only the brand folder is created",
		run: async () => {
			const home = newHome("a4");
			for (const folder of BAIT_FOLDERS) {
				mkdirSync(join(home, folder, "agent"), { recursive: true });
				writeFileSync(join(home, folder, "agent", "settings.json"), "{}\n");
			}
			const before = snapshot(home);
			const result = await engine(["-p", ...trialArgs(), "hello"], { home });
			const after = snapshot(home);
			const touchedBait = changed(before, after).filter((path) => BAIT_FOLDERS.some((folder) => path.startsWith(join(home, folder))));
			const top = readdirSync(home).filter((name) => !BAIT_FOLDERS.includes(name));
			return verdict(
				{
					"engine run exits 0": result.code === 0,
					"0 changed files in bait folders": touchedBait.length === 0,
					[`only new top-level folder is ${BRAND.configDir}`]: top.length === 1 && top[0] === BRAND.configDir,
				},
				[`top-level entries besides bait: ${top.join(", ")}`, ...touchedBait, result.stderr.trim().slice(0, 500)],
			);
		},
	},
	A5: {
		title: "inherited PI_* folders ignored; the brand-prefixed folder variable is honoured",
		run: async () => {
			const home = newHome("a5");
			const trap = tempDir("a5-trap");
			const wanted = join(tempDir("a5-wanted"), "agent");
			const result = await engine(["-p", ...trialArgs(), "hello"], {
				home,
				env: {
					PI_CODING_AGENT_DIR: join(trap, "agent"),
					PI_CODING_AGENT_SESSION_DIR: join(trap, "sessions"),
					[`${BRAND.envPrefix}_CODING_AGENT_DIR`]: wanted,
				},
			});
			const trapFiles = [...snapshot(trap).keys()];
			const sessions = [...snapshot(join(wanted, "sessions")).keys()].filter((path) => path.endsWith(".jsonl"));
			return verdict(
				{
					"engine run exits 0": result.code === 0,
					"0 files in the trap folders": trapFiles.length === 0,
					"1 session file under the brand-prefixed folder": sessions.length === 1,
					"default brand folder not used": !existsSync(agentDir(home)),
				},
				[...trapFiles, ...sessions, result.stderr.trim().slice(0, 500)],
			);
		},
	},
	A6: {
		title: "environment variable document equals the source scan",
		run: async () => {
			const result = await run(node, ["scripts/docs-env.mjs", "--check"]);
			return verdict({ "docs-env --check exits 0": result.code === 0 }, [result.stdout.trim(), result.stderr.trim()]);
		},
	},
	A7: {
		title: "no request to upstream service hosts",
		run: async () => {
			// In-process connections are recorded; the caller's outer network block covers child processes.
			const log = join(tempDir("a7"), "hosts.log");
			const preload = join(ROOT, "scripts/checklist/net-recorder.mjs");
			const result = await engine(["-p", ...trialArgs(), "hello"], {
				env: { NODE_OPTIONS: `--import ${JSON.stringify(pathToFileURL(preload).href)}`, CHECKLIST_NET_LOG: log, HTTP_PROXY: "", HTTPS_PROXY: "", ALL_PROXY: "", http_proxy: "", https_proxy: "", all_proxy: "", NO_PROXY: "*", no_proxy: "*" },
			});
			const records = existsSync(log) ? readFileSync(log, "utf8").split("\n").filter((line) => line !== "") : [];
			const hosts = records.filter((line) => !/^CHECKLIST_NET_RECORDER_READY:\d+$/.test(line));
			const upstream = hosts.filter((host) => /(^|\.)pi\.dev$/.test(host.split(":")[0] ?? ""));
			const remote = hosts.filter((host) => !/^(localhost|127\.0\.0\.1|::1|\[::1\])(:|$)/.test(host));
			return verdict(
				{
					"engine run exits 0": result.code === 0,
					"network recorder preload reported ready": records.includes(`CHECKLIST_NET_RECORDER_READY:${result.pid}`),
					"0 requests to pi.dev hosts": upstream.length === 0,
					"0 requests to any remote host with the scripted provider": remote.length === 0,
				},
				["Child processes are covered by the outer network block, not by the recorder.", `hosts contacted: ${hosts.join(", ") || "(none)"}`, result.stderr.trim().slice(0, 500)],
			);
		},
	},
};
