// Lists the upstream tests that fail when run in place, under the shipped brand, and says for each why.
// Upstream's tests assert upstream's names, so `npm test` runs them in a copy with the upstream brand
// (scripts/test.mjs). This report is the other half of that argument: every failure under the shipped brand must
// be explained by a brand value (name, folder, variable prefix, version, a service the brand turns off).
// The in-place tests and subsequent source reads trust the developer's own working tree.
//
//   node scripts/own-brand-report.mjs --out <report.json> --upstream <vitest-json of the copy run> [--from <vitest-json>]
//
// The verdict of a failing test is `brand` only when the very same test PASSED in the copy run (the copy differs
// from this checkout in the brand's files only, which scripts/test.mjs proves with a diff): then the brand values
// are the only possible cause. On top of that proof the report says which brand values the test's source refers
// to. `--keep <file>` keeps the raw result of the in-place run. Exit code 0 only when no failure is unexplained.

import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { claimTestKey, normalizeTestName } from "./test-names.mjs";
import { fileURLToPath } from "node:url";
import { networkFilter } from "./network-tests.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const brand = JSON.parse(readFileSync(join(root, "brand.json"), "utf8"));
const upstream = JSON.parse(readFileSync(join(root, "scripts/brand.upstream.json"), "utf8"));
const option = (name) => {
	const index = process.argv.indexOf(name);
	return index >= 0 ? process.argv[index + 1] : undefined;
};
const out = option("--out");
const upstreamReport = option("--upstream");
if (out === undefined || upstreamReport === undefined) {
	console.error("Usage: own-brand-report.mjs --out <report.json> --upstream <vitest-json of the copy run> [--from <vitest-json>]");
	process.exit(2);
}

/** Tests that passed in the copy run, keyed by file path inside the checkout and full test name. */
const passedUpstream = new Map();
const failedUpstream = new Set();
// Dump collisions use counts; distinct names merged by checkout-path normalization still stop the report.
const copyNames = new Map();
const hereNames = new Map();
for (const file of JSON.parse(readFileSync(upstreamReport, "utf8")).testResults) {
	const relative = file.name.slice(file.name.indexOf("/packages/") >= 0 ? file.name.indexOf("/packages/") + 1 : 0);
	for (const test of file.assertionResults) {
		const key = `${relative}\n${normalizeTestName(test.fullName)}`;
		claimTestKey(copyNames, key, test.fullName);
		if (test.status === "passed") passedUpstream.set(key, (passedUpstream.get(key) ?? 0) + 1);
		else failedUpstream.add(key);
	}
}
for (const key of failedUpstream) passedUpstream.delete(key);

let reportFile = option("--from");
let temporary;
if (reportFile === undefined) {
	temporary = mkdtempSync(join(tmpdir(), "own-brand-"));
	reportFile = option("--keep") ?? join(temporary, "vitest.json");
	const network = JSON.parse(readFileSync(join(root, "scripts/network-tests.json"), "utf8")).tests;
	const filter = process.env.TEST_NETWORK === "blocked" ? networkFilter(network) : [];
	rmSync(reportFile, { force: true });
	const result = spawnSync(
		process.execPath,
		["scripts/test-all.mjs", "--exclude", "**/test/layers/**", ...filter, "--reporter=json", `--outputFile.json=${reportFile}`],
		{ cwd: root, stdio: "ignore" },
	);
	if (result.error || result.signal || !existsSync(reportFile)) {
		if (temporary !== undefined) rmSync(temporary, { recursive: true, force: true });
		throw new Error(`In-place test run produced no usable report: ${result.error?.message ?? result.signal ?? `exit ${result.status}`}`);
	}
}
const report = JSON.parse(readFileSync(reportFile, "utf8"));
if (temporary !== undefined) rmSync(temporary, { recursive: true, force: true });

const copyRelative = (name) => name.slice(name.indexOf("/packages/") >= 0 ? name.indexOf("/packages/") + 1 : 0);
const seenHere = new Map();
const passedHere = new Map();
for (const file of report.testResults) for (const test of file.assertionResults ?? []) {
	const key = `${copyRelative(file.name)}\n${normalizeTestName(test.fullName)}`;
	claimTestKey(hereNames, key, test.fullName);
	if (test.status === "passed" || test.status === "failed") seenHere.set(key, (seenHere.get(key) ?? 0) + 1);
	if (test.status === "passed") passedHere.set(key, (passedHere.get(key) ?? 0) + 1);
}
const failureCredits = new Map([...passedUpstream].map(([key, count]) => [key, Math.max(0, count - (passedHere.get(key) ?? 0))]));

/** The brand values a test can depend on, recognised by what the test's own source refers to. */
const USES = [
	{ use: "folder", why: `files under "${upstream.configDir}" (this brand reads and writes "${brand.configDir}")`, pattern: /["'`/]\.pi["'`/]/ },
	{ use: "variables", why: `${upstream.envPrefix}_* variables (this brand ignores inherited ones and reads ${brand.envPrefix}_*)`, pattern: /\bPI_[A-Z]/ },
	{ use: "name", why: `the name "${upstream.name}" in text, commands or package fields (this brand prints "${brand.name}")`, pattern: /["'`]pi["'`]|["'` ]pi (?:auth|update|install|list|config|-)|inside pi\b|\bPi\b|π|bin\.pi\b|app: "pi"/ },
	{ use: "services", why: "an upstream service address or the account gateway (this brand turns them off)", pattern: /pi\.dev|radius/i },
	{ use: "version", why: `the package version (this brand reports its own version ${brand.version})`, pattern: /\bVERSION\b|latest-version|getLatestPiRelease/ },
];

/** True when the first engine source line in a failure's stack, or the three lines above it, reads a PI_ variable. */
function readsInternalVariable(message) {
	const frame = /(packages\/[A-Za-z-]+\/src\/[^\s:)]+\.ts):(\d+)/.exec(message) ?? /\b(src\/[^\s:)]+\.ts):(\d+)/.exec(message);
	if (frame === null) return false;
	const candidates = frame[1].startsWith("packages/") ? [frame[1]] : ["packages/coding-agent", "packages/ai", "packages/agent"].map((dir) => `${dir}/${frame[1]}`);
	for (const candidate of candidates) {
		if (candidate.split(/[\\/]/).includes("..") || !resolve(root, candidate).startsWith(resolve(root, "packages") + "/")) continue;
		let lines;
		try {
			lines = readFileSync(join(root, candidate), "utf8").split("\n");
		} catch {
			// Not this package: try the next candidate.
			continue;
		}
		const line = Number(frame[2]);
		return /process\.env\.PI_[A-Z_]+/.test(lines.slice(Math.max(0, line - 4), line).join("\n"));
	}
	return false;
}

const failures = [];
for (const file of report.testResults) {
	if (!file.assertionResults?.length || file.status === "failed" && !file.assertionResults.some((test) => test.status === "failed")) {
		failures.push({ file: file.name.slice(root.length), test: "(file did not run assertions)", message: file.message ?? "No assertion results", passedUnderUpstreamBrand: false, usesInSource: [], messageShowsBrandValue: false, verdict: "NOT EXPLAINED", proof: "Only a passing copy run can prove a test failure is brand-related", brandValuesRole: "description only" });
		continue;
	}
	// The report is input: only a test file inside this checkout is read.
	if (typeof file.name !== "string" || !realpathSync(file.name).startsWith(realpathSync(root) + "/")) {
		failures.push({ file: String(file.name).slice(0, 300), test: "(file outside the checkout)", message: "Report names a file outside packages/", passedUnderUpstreamBrand: false, usesInSource: [], messageShowsBrandValue: false, verdict: "NOT EXPLAINED", proof: "Only files of this checkout are judged", brandValuesRole: "description only" });
		continue;
	}
	const source = readFileSync(realpathSync(file.name), "utf8");
	const uses = USES.filter((entry) => entry.pattern.test(source)).map((entry) => entry.use);
	for (const test of file.assertionResults) {
		if (test.status !== "failed") continue;
		const message = (test.failureMessages ?? []).join("\n");
		const relative = file.name.slice(root.length);
		// The assertion text only, without the stack: the checkout folder may be named like the brand.
		const assertionMessage = message.split(/\n\s*(?:at\s|❯)/)[0];
		// Direct evidence: the assertion itself shows this brand's name, folder or version where the test expects
		// upstream's, or the failure happens at engine code that reads an internal variable (this brand drops
		// inherited internal variables at start).
		const direct = [brand.name, brand.configDir, `'${brand.version}'`].some((value) => assertionMessage.includes(value))
			|| readsInternalVariable(message) && /PI_[A-Z_]+/.test(assertionMessage);
		// Indirect evidence: the runner cuts most messages short ("expected [ Array(1) ] to deeply equal ..."), so
		// they show neither name. Then the test file itself must read a brand value. Neither kind explains a
		// failure alone: the test must also have passed in the copy, where only the brand's files differ.
		const evidence = direct ? "direct" : uses.length > 0 ? "indirect" : "none";
		const key = `${copyRelative(file.name)}\n${normalizeTestName(test.fullName)}`;
		const credit = failureCredits.get(key) ?? 0;
		const passedInCopy = credit > 0;
		if (passedInCopy) failureCredits.set(key, credit - 1);
		failures.push({
			file: relative,
			test: test.fullName,
			message: message.split("\n").find((line) => line.trim() !== "")?.slice(0, 300) ?? "",
			// The decisive fact: the same test passed where only the brand's files differ.
			passedUnderUpstreamBrand: passedInCopy,
			proof: "The same test passing in the upstream-brand copy run is the proof",
			brandValuesRole: "description only; not independent proof",
			// Which brand values the test file refers to (a description of the cause, not the proof).
			usesInSource: uses,
			// "direct": the assertion shows a brand value; "indirect": only the test file reads one; "none".
			evidence,
			// True when the assertion message itself shows this brand's name, folder or version.
			messageShowsBrandValue: direct,
			verdict: passedInCopy && evidence !== "none" ? "brand" : "NOT EXPLAINED",
		});
	}
	if (file.status === "failed" && file.message) failures.push({ file: file.name, test: "(file hook failed)", message: file.message, passedUnderUpstreamBrand: false, usesInSource: [], verdict: "NOT EXPLAINED" });
}
// A test that passed in the copy run must appear here as passed or as a judged failure: a crashed worker, a failed
// hook or a skip that removes it is not explained by the brand, whatever other failures were.
// Keys are built the way the copy run builds them (from "packages/" on), so both runs name a test alike.
for (const [key, count] of passedUpstream) {
	const here = seenHere.get(key) ?? 0;
	if (here >= count) continue;
	const [file, test] = key.split("\n");
	for (let missing = here; missing < count; missing++) failures.push({ file, test, message: `Passed in the upstream-brand copy but did not pass or fail here (skipped, hook failure or missing file); copy: ${count}; here: ${here}`, passedUnderUpstreamBrand: true, usesInSource: [], messageShowsBrandValue: false, verdict: "NOT EXPLAINED", proof: "A missing result is not proof of a brand difference", brandValuesRole: "description only" });
}
if (report.numTotalTests === 0 || (report.success === false || report.numFailedTestSuites > 0) && failures.length === 0) failures.push({ file: "(run)", test: "(test run failed)", message: "The run failed or executed zero tests without an assertion failure", passedUnderUpstreamBrand: false, usesInSource: [], messageShowsBrandValue: false, verdict: "NOT EXPLAINED", proof: "No passing copy run proof is available", brandValuesRole: "description only" });
const unexplained = failures.filter((failure) => failure.verdict !== "brand");
const summary = {
	brand: brand.name,
	total: report.numTotalTests,
	passed: report.numPassedTests,
	failed: failures.length,
	unexplained: unexplained.length,
	passedUnderUpstreamBrand: failures.filter((failure) => failure.passedUnderUpstreamBrand).length,
	directEvidence: failures.filter((failure) => failure.verdict === "brand" && failure.evidence === "direct").length,
	indirectEvidence: failures.filter((failure) => failure.verdict === "brand" && failure.evidence === "indirect").length,
	messageShowsBrandValue: failures.filter((failure) => failure.messageShowsBrandValue).length,
	byUse: Object.fromEntries(USES.map((entry) => [entry.use, failures.filter((failure) => failure.usesInSource.includes(entry.use)).length])),
	uses: Object.fromEntries(USES.map((entry) => [entry.use, entry.why])),
};
writeFileSync(out, `${JSON.stringify({ summary, failures }, null, "\t")}\n`);
console.log(`under the shipped brand: ${summary.passed} passed, ${summary.failed} failed; passed in the upstream-brand copy: ${summary.passedUnderUpstreamBrand}; not explained: ${summary.unexplained}`);
for (const failure of unexplained.slice(0, 20)) console.log(`NOT EXPLAINED: ${failure.file} > ${failure.test}: ${failure.message}`);
process.exit(unexplained.length === 0 ? 0 : 1);
