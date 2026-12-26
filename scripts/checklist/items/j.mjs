// Section J: taking upstream changes.

import { isAbsolute } from "node:path";
import { MAX_UPSTREAM_FILES } from "../../upstream-surface.mjs";
import { nodeTestSummary, ROOT, run, UPSTREAM, verdict } from "../lib.mjs";

const node = process.execPath;
// Needs the real sandbox, which only this section's J3 may start; the scripts test bundle cannot run it.
const TERMINAL_TEST = "scripts/confine-terminal.j3test.mjs";
const git = (args) => run("git", args, { cwd: ROOT });

export const J = {
	J1: {
		title: "pinned upstream commit is recorded and is an ancestor; pushing upstream is disabled",
		run: async () => {
			const ancestor = await git(["merge-base", "--is-ancestor", UPSTREAM.commit, "HEAD"]);
			const upstreamHead = await git(["symbolic-ref", `refs/remotes/${UPSTREAM.remote}/HEAD`]);
			const upstreamAncestor = upstreamHead.code === 0 ? await git(["merge-base", "--is-ancestor", UPSTREAM.commit, upstreamHead.stdout.trim()]) : { code: 1 };
			const pushUrl = await git(["remote", "get-url", "--push", "--all", UPSTREAM.remote]);
			const fetchUrl = await git(["remote", "get-url", UPSTREAM.remote]);
			return verdict(
				{
					"UPSTREAM.json names a 40-character commit": /^[0-9a-f]{40}$/.test(UPSTREAM.commit),
					"pinned commit is an ancestor of HEAD": ancestor.code === 0,
					"pinned commit is an ancestor of the upstream tracking branch": upstreamAncestor.code === 0,
					"fetch URL is the recorded repository": fetchUrl.code === 0 && fetchUrl.stdout.trim() === UPSTREAM.repo,
					"push URL is not a real remote": pushUrl.code === 0 && pushUrl.stdout.trim().split("\n").every((url) => url === "DISABLED_NO_PUSH"),
				},
				[`pin: ${UPSTREAM.commit}`, `push disabled: ${pushUrl.code === 0 && pushUrl.stdout.trim().split("\n").every((url) => url === "DISABLED_NO_PUSH")}`],
			);
		},
	},
	J2: {
		title: `edits to upstream files stay within the budget (${MAX_UPSTREAM_FILES} files, 1500 lines)`,
		run: async () => {
			const result = await run(node, ["scripts/upstream-surface.mjs"]);
			const match = /(\d+)\/(\d+) files, (\d+)\/1500 lines/.exec(result.stdout);
			return verdict(
				{
					"upstream-surface exits 0": result.code === 0,
					[`files <= ${MAX_UPSTREAM_FILES}`]: match !== null && Number(match[2]) === MAX_UPSTREAM_FILES && Number(match[1]) <= MAX_UPSTREAM_FILES,
					"lines <= 1500": match !== null && Number(match[3]) <= 1500,
				},
				[result.stdout.trim().split("\n").at(-1) ?? ""],
			);
		},
	},
	J3: {
		title: "merge rehearsal from 300 upstream commits back: 0 conflicts and the repository check passes",
		run: async () => {
			const wrapper = process.env.ENGINE_ISO_WRAPPER;
			if (wrapper === undefined || !isAbsolute(wrapper)) {
				return verdict({ "ENGINE_ISO_WRAPPER is required and must be an absolute path": false });
			}
			const terminal = nodeTestSummary(TERMINAL_TEST, await run(node, ["--test", "--test-reporter=tap", TERMINAL_TEST]));
			const result = await run(node, ["scripts/upstream-sync.mjs", "--rehearse", "300", "--check"], {
				timeoutMs: 900_000,
			});
			const text = result.stdout + result.stderr;
			const probes = result.stdout.split("\n").filter((line) => /^(check confinement:|confinement (invocation )?probe:)/.test(line));
			const required = [
				"check confinement: active",
				"confinement probe: write outside the clone -> failed",
				"confinement probe: outside network -> failed",
				"confinement probe: read of a credential folder -> failed",
				"confinement probe: terminal device open -> failed",
				...(process.platform === "darwin" ? ["/usr/bin/open", "/usr/bin/osascript", "/bin/launchctl"].map(path => `confinement probe: desktop handover ${path} -> failed`) : []),
				"confinement invocation probe: pass",
			];
			const worktrees = await git(["worktree", "list"]);
			return verdict(
				{
					"terminal test ran in full: 1 or more tests, all passed, none skipped": terminal.ok,
					"rehearsal exits 0": result.code === 0,
					"foreign checks ran under filesystem confinement": /^check confinement: active$/m.test(result.stdout),
					"both checked invocations proved write and read confinement": (result.stdout.match(/^confinement invocation probe: pass$/gm) ?? []).length === 2,
					"base and merged checks each proved every required denial": probes.length === 2 * required.length && probes.every((line, i) => line === required[i % required.length]),
					"0 conflicted files": /^Rehearsal 300: 0 conflicted files$/m.test(result.stdout),
					"merged tree passes the repository check": /^merged-check: exit 0$/m.test(result.stdout),
					"temporary worktree removed": worktrees.code === 0 && !/upstream-rehearse/.test(worktrees.stdout),
				},
				[`terminal test ${terminal.line}`, ...text.split("\n").filter((line) => /base-check|base-skew|Rehearsal|merged-check|Cleanup|confinement|Upstream sync:/.test(line))],
			);
		},
	},
	J4: {
		title: "upstream dry run reports new commits and overlapping files; the procedure is documented",
		run: async () => {
			const result = await run(node, ["scripts/upstream-sync.mjs", "--dry-run"]);
			const documented = await run("grep", ["-c", "upstream-sync.mjs", "docs/UPSTREAM.md"]);
			return verdict(
				{
					"dry run exits 0": result.code === 0,
					"reports commits ahead and overlapping files": /\d+ commits ahead; \d+ overlapping/.test(result.stdout),
					"docs/UPSTREAM.md describes the command": documented.code === 0 && Number(documented.stdout.trim()) > 0,
				},
				[result.stdout.trim().split("\n").at(-1) ?? ""],
			);
		},
	},
};
