// Section K, the items that run the whole repository: checks, the full test run, skipped tests, coverage,
// the generated API document, commits, and the gap list.

import { existsSync, readFileSync, rmSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { CODING_AGENT, evidenceDir, lastLines, ROOT, run, tempDir, UPSTREAM, verdict } from "../lib.mjs";

const node = process.execPath;

/** The machine-readable results a full run leaves in the evidence folder. */
function reports() {
	return {
		upstream: join(evidenceDir(), "K2-upstream-brand-run.json"),
		ownBrand: join(evidenceDir(), "K2-own-brand-failures.json"),
		baseline: join(evidenceDir(), "K3-baseline-run.json"),
	};
}

/** Number of tests the upstream suite passed at the pinned commit, before any change. */
const BASELINE_PASSED = 26585;

/** A digest of which tests a JSON report holds and whether each ran: file (from packages/), full name, ran or not. */
function baselineDigest(path) {
	const lines = [];
	for (const file of JSON.parse(readFileSync(path, "utf8")).testResults) {
		const name = String(file.name).replace(/^.*?\/packages\//, "packages/");
		for (const test of file.assertionResults) lines.push(`${name}\t${test.fullName}\t${test.status === "passed" || test.status === "failed" ? "ran" : "not-run"}`);
	}
	return createHash("sha256").update(lines.sort().join("\n")).digest("hex");
}

export const K2_ITEMS = {
	K1: {
		title: "type check, lint and repository checks exit 0 with no warning",
		run: async () => {
			const result = await run("npm", ["run", "check"], { timeoutMs: 600_000 });
			const text = result.stdout + result.stderr;
			const warnings = text.split("\n").filter((line) => /\bwarnings?\b|\bwarn\b/i.test(line) && !/\b0 warnings\b/.test(line));
			return verdict(
				{ "npm run check exits 0": result.code === 0, "0 warning lines": warnings.length === 0, "no step failed": !/check failed/.test(text) },
				[lastLines(text, 6), ...warnings.slice(0, 10)],
			);
		},
	},
	K2: {
		title: "the full test run exits 0; passed tests are not fewer than the baseline; failures under the shipped brand are all brand-caused",
		run: async () => {
			const files = reports();
			rmSync(files.upstream, { force: true });
			rmSync(files.ownBrand, { force: true });
			const test = await run("npm", ["test"], { env: { ...process.env, TEST_JSON_REPORT: files.upstream }, timeoutMs: 1_800_000 });
			const text = test.stdout + test.stderr;
			const report = existsSync(files.upstream) ? JSON.parse(readFileSync(files.upstream, "utf8")) : {};
			const counts = Number.isSafeInteger(report.numPassedTests) && report.numPassedTests >= 0 && Number.isSafeInteger(report.numFailedTests) && report.numFailedTests >= 0
				? [{ failed: report.numFailedTests, passed: report.numPassedTests }] : [];
			const passed = counts.reduce((sum, entry) => sum + entry.passed, 0);
			// What failed, when something did: kept in the evidence so a failure can be read afterwards.
			const failureLines = test.code === 0 ? [] : text.split("\n").filter((line) => /FAILED|^not ok|✖|^\s*FAIL |Error:|differ|exit/.test(line)).slice(0, 30).map((line) => `npm test: ${line.slice(0, 300)}`);
			const differing = /files that differ between the working tree and the copy \((\d+)\): (.*)/.exec(text);
			const own = await run(node, ["scripts/own-brand-report.mjs", "--out", files.ownBrand, "--upstream", files.upstream], {
				env: process.env,
				timeoutMs: 1_800_000,
			});
			const ownSummary = existsSync(files.ownBrand) ? JSON.parse(readFileSync(files.ownBrand, "utf8")).summary : {};
			const brandOnly = differing !== null && !/differs outside the brand/.test(text);
			// Indirect evidence (the test file reads a brand value, the message is cut short) explains a failure only
			// together with both facts: the test passed in the copy, and the copy differs in the brand's files only.
			const indirect = ownSummary.indirectEvidence ?? 0;
			return verdict(
				{
					"npm test exits 0": test.code === 0,
					"both parts passed (upstream suite, own suite)": /upstream suite: passed; own suite: passed/.test(text),
					"0 failed tests": counts.length === 1 && report.success === true && counts.every((entry) => entry.failed === 0),
					[`passed tests (${passed}) are not fewer than the baseline (${BASELINE_PASSED})`]: passed >= BASELINE_PASSED,
					"the copy differs from the working tree in the brand's files only": brandOnly,
					"failures explained by indirect evidence rest on that difference and on passing in the copy": Number.isSafeInteger(indirect) && Number.isSafeInteger(ownSummary.directEvidence) && (indirect === 0 || brandOnly) && indirect + ownSummary.directEvidence === ownSummary.failed,
					"under the shipped brand every failing upstream test passed in the copy and has a brand cause (0 unexplained)":
						own.code === 0 && ownSummary.unexplained === 0 && ownSummary.failed > 0 && ownSummary.passedUnderUpstreamBrand === ownSummary.failed,
				},
				[
					...failureLines,
					`runs: ${counts.map((entry) => `${entry.passed} passed/${entry.failed} failed`).join("; ")}`,
					`differing files: ${differing?.[2] ?? "(line not found)"}`,
					`shipped brand: failed ${ownSummary.failed}; passed in the upstream-brand copy ${ownSummary.passedUnderUpstreamBrand}; unexplained ${ownSummary.unexplained}; direct evidence ${ownSummary.directEvidence}; indirect evidence ${ownSummary.indirectEvidence}; refers to ${JSON.stringify(ownSummary.byUse ?? {})}`,
					...text.split("\n").filter((line) => /TEST_NETWORK=blocked/.test(line)),
					lastLines(own.stdout + own.stderr, 3),
				],
			);
		},
	},
	K3: {
		title: "skipped tests: none that the baseline ran (except the named network test); all listed with their reason",
		run: async () => {
			const files = reports();
			const result = await run(node, ["scripts/skipped-tests.mjs", "--report", files.upstream, "--baseline", files.baseline, "--check"]);
			const summary = /skipped tests: (\d+) listed; new against the baseline: (\d+); network: (\d+); without a reason: (\d+)/.exec(result.stdout);
			const path = join(ROOT, "docs/SKIPPED-TESTS.md");
			const document = existsSync(path) ? readFileSync(path, "utf8") : "";
			// A test skipped in several test projects is listed once with "(N번)".
			const listed = document
				.split("\n")
				.filter((line) => line.startsWith("- ") && !/^- (돌지|기준선|이유를)/.test(line))
				.reduce((sum, line) => sum + Number(/ \((\d+)번\)$/.exec(line)?.[1] ?? 1), 0);
			return verdict(
				{
					"the fixed evidence baseline is used": process.env.CHECKLIST_BASELINE_REPORT === undefined || process.env.CHECKLIST_BASELINE_REPORT === files.baseline || existsSync(process.env.CHECKLIST_BASELINE_REPORT) && baselineDigest(process.env.CHECKLIST_BASELINE_REPORT) === baselineDigest(files.baseline),
					// The report file itself differs from run to run (durations, times). What is fixed is which tests the
					// pinned upstream commit has and which of them run: that list is compared with the recorded one.
					"the baseline holds the recorded set of tests of the pinned upstream commit": baselineDigest(files.baseline) === "a45fa28a7cf6adef4efbeb153964b0224e9b0f50779b1f0e5e915af59dbc388e",
					"the document equals what the run's result gives (--check exits 0)": result.code === 0,
					"0 tests skipped here that the baseline ran, besides the network ones": summary !== null && summary[2] === "0",
					"0 skipped tests without a reason": summary !== null && summary[4] === "0",
					"the number of listed tests equals the number of tests that did not run": summary !== null && listed === Number(summary[1]),
				},
				[result.stdout.trim(), result.stderr.trim(), `listed lines: ${listed}`, `baseline: ${files.baseline}; digest of its test list: ${baselineDigest(files.baseline)}`],
			);
		},
	},
	K4: {
		title: "coverage of the new code: lines 90% or more, branches 85% or more",
		run: async () => {
			// The tests of the new code run in two projects (shared workers, and isolated files that need fresh module
			// state). A line or branch counts as covered when either run reaches it.
			const runs = [];
			for (const [label, config] of [
				["shared", []],
				["isolated", ["--config", "vitest.isolated.config.ts"]],
			]) {
				const folder = tempDir(`k4-${label}`);
				const result = await run(
					"npx",
					// --no-install: only the vitest installed in this checkout runs; nothing is fetched.
					["--no-install", "vitest", "run", ...config, "test/layers", "--coverage.enabled", "--coverage.provider=v8", "--coverage.reporter=json", `--coverage.reportsDirectory=${folder}`, "--coverage.include=src/layers/**/*.ts"],
					{ cwd: CODING_AGENT, timeoutMs: 900_000 },
				);
				const file = join(folder, "coverage-final.json");
				runs.push({ label, code: result.code, data: existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : undefined, tail: lastLines(result.stdout + result.stderr, 4) });
			}
			const totals = { lines: 0, linesHit: 0, branches: 0, branchesHit: 0 };
			const perFile = [];
			const files = new Set(runs.flatMap((entry) => Object.keys(entry.data ?? {})));
			for (const file of files) {
				const reports = runs.map((entry) => entry.data?.[file]).filter((report) => report !== undefined);
				// Line coverage as the reporters compute it: a line is hit when a statement starting on it ran.
				const lines = new Map();
				const branches = new Map();
				for (const report of reports) {
					for (const [id, location] of Object.entries(report.statementMap)) {
						const line = location.start.line;
						lines.set(line, (lines.get(line) ?? 0) + report.s[id]);
					}
					for (const [id, counts] of Object.entries(report.b)) {
						for (const [index, count] of counts.entries()) {
							const key = `${id}:${index}`;
							branches.set(key, (branches.get(key) ?? 0) + count);
						}
					}
				}
				const hit = (map) => [...map.values()].filter((count) => count > 0).length;
				totals.lines += lines.size;
				totals.linesHit += hit(lines);
				totals.branches += branches.size;
				totals.branchesHit += hit(branches);
				perFile.push({ file: file.slice(file.indexOf("/src/layers/") + 12), missedLines: lines.size - hit(lines), missedBranches: branches.size - hit(branches) });
			}
			const percent = (part, whole) => (whole === 0 ? 0 : (100 * part) / whole);
			const linePct = percent(totals.linesHit, totals.lines);
			const branchPct = percent(totals.branchesHit, totals.branches);
			return verdict(
				{
					"the tests of the new code pass in both projects": runs.every((entry) => entry.code === 0 && entry.data !== undefined),
					"line coverage >= 90%": linePct >= 90,
					"branch coverage >= 85%": branchPct >= 85,
				},
				[
					`lines ${linePct.toFixed(2)}% (${totals.linesHit}/${totals.lines}); branches ${branchPct.toFixed(2)}% (${totals.branchesHit}/${totals.branches}); files ${files.size}`,
					...perFile.filter((entry) => entry.missedLines + entry.missedBranches > 0).sort((x, y) => y.missedLines - x.missedLines).slice(0, 12).map((entry) => `  ${entry.file}: ${entry.missedLines} lines, ${entry.missedBranches} branches not reached`),
					...runs.filter((entry) => entry.code !== 0).map((entry) => `${entry.label}: ${entry.tail}`),
				],
			);
		},
	},
	K5: {
		title: "the layer API document is generated from the code and every public name is described",
		run: async () => {
			const result = await run(node, ["scripts/layer-api.mjs", "--check"]);
			return verdict({ "layer-api --check exits 0 (document in sync, no name without a description)": result.code === 0 }, [
				result.stdout.trim(),
				result.stderr.trim(),
			]);
		},
	},
	K10: {
		title: "commits: clean working tree, no push address, every commit passes the repository check on its own and is in the report",
		run: async () => {
			const git = (args) => run("git", args, { cwd: ROOT });
			const status = await git(["-c", "status.showUntrackedFiles=all", "status", "--porcelain", "--untracked-files=all"]);
			const flags = await git(["ls-files", "-v"]);
			const push = await git(["remote", "get-url", "--push", "--all", UPSTREAM.remote]);
			const remotes = (await git(["remote"])).stdout.trim().split("\n");
			const out = join(evidenceDir(), "K10-commit-checks.json");
			rmSync(out, { force: true });
			const checks = await run(node, ["scripts/commit-checks.mjs", "--out", out], { timeoutMs: 3_600_000 });
			const results = existsSync(out) ? JSON.parse(readFileSync(out, "utf8")) : [];
			const history = await git(["rev-list", "--reverse", "--end-of-options", `${UPSTREAM.commit}..HEAD`]);
			const commits = history.stdout.trim().split("\n").filter(Boolean);
			return verdict(
				{
					"git status is empty": status.code === 0 && status.stdout.trim() === "",
					"no index flags hide working changes": flags.code === 0 && !/^[a-zS] /m.test(flags.stdout),
					"the only remote is upstream and its push address is not usable":
						remotes.length === 1 && remotes[0] === UPSTREAM.remote && push.code === 0 && push.stdout.trim().split("\n").every((url) => url === "DISABLED_NO_PUSH"),
					"every commit since the pin passes npm run check on its own tree":
						checks.code === 0 && results.length > 0 && results.every((entry) => entry.exit === 0),
					"the report covers the complete history since the pin":
						history.code === 0 && results.length === commits.length && commits.every((commit, i) => results[i].commit === commit),
				},
				[
					`commits: ${results.length}; failing: ${results.filter((entry) => entry.exit !== 0).map((entry) => entry.commit.slice(0, 8)).join(", ") || "none"}`,

					`expected commits: ${commits.length}`,
				],
			);
		},
	},
	K11: {
		title: "every row of the gap list is closed",
		run: async () => {
			const gaps = readFileSync(join(ROOT, "docs/GAPS.md"), "utf8");
			const numberOf = (line) => /^\| ([A-Z]\d+) \|/.exec(line)?.[1];
			const checklist = readFileSync(join(ROOT, "docs/CHECKLIST.md"), "utf8")
				.split("\n")
				.map(numberOf)
				.filter((number) => number !== undefined);
			// The gap list also has a table of work units (U01...): the gap rows are those with a checklist number.
			const rows = gaps.split("\n").filter((line) => checklist.includes(numberOf(line)));
			const open = rows.filter((line) => !/\| 닫힘 \|\s*$/.test(line));
			const missing = checklist.filter((number) => !rows.some((line) => numberOf(line) === number));
			return verdict(
				{
					"the gap list has one row per checklist item": rows.length === checklist.length && missing.length === 0 && rows.length >= 89,
					"0 open rows": open.length === 0,
				},
				[`rows: ${rows.length}; checklist items: ${checklist.length}; open: ${open.length}`, ...open.slice(0, 10).map((line) => line.slice(0, 60))],
			);
		},
	},
};
