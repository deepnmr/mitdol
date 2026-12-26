import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

function fixture(run) {
	const root = mkdtempSync(join(tmpdir(), "own-brand-test-"));
	try {
		mkdirSync(join(root, "scripts"));
		copyFileSync(new URL("./own-brand-report.mjs", import.meta.url), join(root, "scripts/own-brand-report.mjs"));
		copyFileSync(new URL("./network-tests.mjs", import.meta.url), join(root, "scripts/network-tests.mjs"));
		if (existsSync(new URL("./test-names.mjs", import.meta.url))) copyFileSync(new URL("./test-names.mjs", import.meta.url), join(root, "scripts/test-names.mjs"));
		writeFileSync(join(root, "brand.json"), JSON.stringify({ name: "engine", configDir: ".engine", version: "1.2.3", envPrefix: "ENGINE" }));
		writeFileSync(join(root, "scripts/brand.upstream.json"), JSON.stringify({ name: "pi", configDir: ".pi", envPrefix: "PI" }));
		writeFileSync(join(root, "scripts/network-tests.json"), JSON.stringify({ tests: [] }));
		writeFileSync(join(root, "test.ts"), "const unrelated = true;\n");
		const report = { success: true, numTotalTests: 1, numPassedTests: 1, testResults: [{ name: join(root, "test.ts"), status: "passed", assertionResults: [{ fullName: "case", status: "passed" }] }] };
		const upstream = join(root, "upstream.json"), from = join(root, "from.json"), out = join(root, "out.json");
		writeFileSync(upstream, JSON.stringify(report));
		const cli = (value, options = []) => {
			writeFileSync(from, JSON.stringify(value));
			return spawnSync(process.execPath, ["scripts/own-brand-report.mjs", "--out", out, "--upstream", upstream, ...options.length ? options : ["--from", from]], { cwd: root, encoding: "utf8", env: { ...process.env, TEST_NETWORK: "blocked" } });
		};
		run({ root, report, cli, out, from });
	} finally { rmSync(root, { recursive: true, force: true }); }
}

test("a test that passed in the copy but is skipped or missing here stays unexplained", () => fixture(({ report, cli, out }) => {
	for (const testResults of [[], [{ ...report.testResults[0], assertionResults: [{ fullName: "case", status: "skipped" }] }]]) {
		const result = cli({ ...report, numPassedTests: 0, testResults });
		assert.equal(result.status, 1, result.stderr);
		assert.ok(JSON.parse(readFileSync(out)).summary.unexplained > 0);
	}
}));

test("a report naming a file outside the checkout is not read", () => fixture(({ report, cli, out }) => {
	const result = cli({ ...report, testResults: [...report.testResults, { name: "/etc/hosts", status: "failed", assertionResults: [{ fullName: "x", status: "failed" }] }] });
	assert.equal(result.status, 1, result.stderr);
	assert.ok(JSON.parse(readFileSync(out)).failures.some((failure) => failure.test === "(file outside the checkout)"));
}));

test("file load failures and zero executed tests cannot pass", () => fixture(({ report, cli, out }) => {
	for (const status of ["failed", "passed"]) {
		const result = cli({ ...report, success: false, numTotalTests: 0, numPassedTests: 0, numFailedTestSuites: 1, testResults: [{ ...report.testResults[0], status, assertionResults: [] }] });
		assert.equal(result.status, 1, result.stderr);
		assert.ok(JSON.parse(readFileSync(out)).summary.unexplained > 0);
	}
}));

test("failed file hooks remain unexplained even beside a brand-explained assertion", () => fixture(({ root, report, cli, out }) => {
	mkdirSync(join(root, "packages/a/test"), { recursive: true });
	const source = join(root, "packages/a/test/case.ts");
	writeFileSync(source, 'const name = "pi";');
	writeFileSync(join(root, "upstream.json"), JSON.stringify({ ...report, testResults: [{ ...report.testResults[0], name: source }] }));
	const result = cli({ ...report, success: false, numFailedTestSuites: 2, testResults: [
		{ ...report.testResults[0], name: source, status: "failed", assertionResults: [{ fullName: "case", status: "failed", failureMessages: ["engine"] }] },
		{ ...report.testResults[0], name: source, status: "failed", assertionResults: [{ fullName: "hook case", status: "skipped" }] },
	] });
	assert.equal(result.status, 1, result.stderr);
	assert.ok(JSON.parse(readFileSync(out)).summary.unexplained > 0);
}));

test("source frames cannot escape the checkout and mixed duplicate results cannot prove a pass", () => fixture(({ root, report, cli, out }) => {
	mkdirSync(join(root, "packages/a/test"), { recursive: true });
	const source = join(root, "packages/a/test/case.ts");
	writeFileSync(source, 'const name = "pi";');
	writeFileSync(join(root, "upstream.json"), JSON.stringify({ ...report, testResults: [{ ...report.testResults[0], name: source, assertionResults: [{ fullName: "case", status: "passed" }, { fullName: "case", status: "failed" }] }] }));
	const result = cli({ ...report, success: false, testResults: [{ ...report.testResults[0], name: source, assertionResults: [{ fullName: "case", status: "failed", failureMessages: ["packages/x/src/../../../../secret.ts:4"] }] }] });
	assert.equal(result.status, 1);
	assert.equal(JSON.parse(readFileSync(out)).failures[0].passedUnderUpstreamBrand, false);
}));

test("a failed spawn cannot reuse a kept report", () => fixture(({ report, cli, from }) => {
	const result = cli(report, ["--keep", from]);
	assert.notEqual(result.status, 0);
}));

test("blocked network names are literal and empty lists do not filter", () => fixture(({ root, report, cli }) => {
	writeFileSync(join(root, "scripts/test-all.mjs"), `import { writeFileSync } from 'node:fs';\nconst filter = process.argv.indexOf('-t');\nif (${JSON.stringify("EMPTY")} === 'EMPTY' && filter !== -1) process.exit(3);\nwriteFileSync(process.argv.find(a => a.startsWith('--outputFile.json=')).split('=').slice(1).join('='), ${JSON.stringify(JSON.stringify(report))});`);
	assert.equal(cli(report, ["--keep", join(root, "kept.json")]).status, 0);
	writeFileSync(join(root, "scripts/network-tests.json"), JSON.stringify({ tests: [{ file: "packages/agent/test/live.test.ts", fullName: "network (live).*" }] }));
	writeFileSync(join(root, "scripts/test-all.mjs"), `import { writeFileSync } from 'node:fs';\nconst pattern = new RegExp(process.argv[process.argv.indexOf('-t') + 1]);\nif (pattern.test('network (live).*') || !pattern.test('network liveX')) process.exit(3);\nwriteFileSync(process.argv.find(a => a.startsWith('--outputFile.json=')).split('=').slice(1).join('='), ${JSON.stringify(JSON.stringify(report))});`);
	assert.equal(cli(report, ["--keep", join(root, "kept.json")]).status, 0);
}));

test("unrelated failures stay unexplained and every failure labels its proof", () => fixture(({ report, cli, out }) => {
	const failed = { ...report, success: false, numPassedTests: 0, testResults: [{ ...report.testResults[0], status: "failed", assertionResults: [{ fullName: "case", status: "failed", failureMessages: ["unrelated failure"] }] }] };
	assert.equal(cli(failed).status, 1);
	const failure = JSON.parse(readFileSync(out)).failures[0];
	assert.equal(failure.verdict, "NOT EXPLAINED");
	assert.match(failure.proof, /copy run/);
	assert.match(failure.brandValuesRole, /description/);
}));

test("a test whose name holds the checkout path is the same test in the copy and here", () => fixture(({ root, report, cli, out }) => {
	const named = (name, status = "passed") => ({ ...report, testResults: [{ ...report.testResults[0], assertionResults: [{ fullName: name, status }] }] });
	const copy = (name) => writeFileSync(join(root, "upstream.json"), JSON.stringify(named(name)));
	// Only the folder in front of packages/ differs: one test.
	copy("entry runs through file:///tmp/copy-ab12/checkout/packages/ai/src/models.ts");
	let result = cli(named(`entry runs through file://${root}/packages/ai/src/models.ts`));
	assert.equal(result.status, 0, result.stderr + result.stdout);
	assert.equal(JSON.parse(readFileSync(out)).summary.unexplained, 0);
	// A test that is really missing here stays unexplained.
	result = cli(named("another test"));
	assert.equal(result.status, 1);
	assert.ok(JSON.parse(readFileSync(out)).summary.unexplained > 0);
	// An address that does not point into packages/ is left as it is: different addresses are different tests.
	copy("reads file:///etc/passwd");
	result = cli(named("reads file:///other/etc/passwd"));
	assert.equal(result.status, 1);
	assert.ok(JSON.parse(readFileSync(out)).summary.unexplained > 0);
	result = cli(named("reads file:///etc/passwd"));
	assert.equal(result.status, 0, result.stderr + result.stdout);
}));

test("two different test names that become one key stop the report", () => fixture(({ root, report, cli }) => {
	const two = { ...report, numTotalTests: 2, numPassedTests: 2, testResults: [{ ...report.testResults[0], assertionResults: [
		{ fullName: "runs file:///a/packages/x/y.ts", status: "passed" },
		{ fullName: "runs file:///b/packages/x/y.ts", status: "passed" },
	] }] };
	writeFileSync(join(root, "upstream.json"), JSON.stringify(two));
	const result = cli(two);
	assert.notEqual(result.status, 0);
	assert.match(result.stderr + result.stdout, /same key|become one/i);
}));

test("brand words elsewhere in a source or stack cannot explain unrelated failures or hook errors", () => fixture(({ root, report, cli, out }) => {
	mkdirSync(join(root, "packages/a/test"), { recursive: true });
	const name = join(root, "packages/a/test/x.ts");
	writeFileSync(name, 'const unrelatedBrandWord = "pi";');
	writeFileSync(join(root, "upstream.json"), JSON.stringify({ ...report, testResults: [{ ...report.testResults[0], name }] }));
	const failed = { ...report.testResults[0], name, status: "failed", message: "afterAll failed", assertionResults: [{ fullName: "case", status: "failed", failureMessages: [`unrelated failure\n at ${name}:1`] }] };
	assert.equal(cli({ ...report, success: false, numFailedTestSuites: 1, testResults: [failed] }).status, 1);
	assert.ok(JSON.parse(readFileSync(out)).summary.unexplained > 0);
}));

test("a failure whose message is cut short is explained by its file reading a brand value and by passing in the copy", () => fixture(({ root, report, cli, out }) => {
	mkdirSync(join(root, "packages/a/test"), { recursive: true });
	const name = join(realpathSync(root), "packages/a/test/login.ts");
	// The test file expects upstream's command name; the runner's message shows neither name.
	writeFileSync(name, 'expect(lines).toEqual(["Usage: pi auth logout <provider>"]);');
	const other = join(realpathSync(root), "packages/a/test/plain.ts");
	writeFileSync(other, "const nothingOfTheBrand = 1;");
	const passed = (file, fullName) => ({ name: file, status: "passed", assertionResults: [{ fullName, status: "passed" }] });
	writeFileSync(join(root, "upstream.json"), JSON.stringify({ ...report, numTotalTests: 2, numPassedTests: 2, testResults: [passed(name, "logout usage"), passed(other, "plain case")] }));
	const failed = (file, fullName) => ({ name: file, status: "failed", assertionResults: [{ fullName, status: "failed", failureMessages: ["AssertionError: expected [ Array(1) ] to deeply equal [ Array(1) ]\n    at " + file + ":1:1"] }] });
	// Only the brand-reading file fails: explained, by indirect evidence, and the report exits 0.
	const one = cli({ ...report, success: false, numTotalTests: 2, numPassedTests: 1, numFailedTestSuites: 3, testResults: [failed(name, "logout usage"), passed(other, "plain case")] });
	assert.equal(one.status, 0, one.stdout + one.stderr);
	const first = JSON.parse(readFileSync(out));
	assert.equal(first.failures.length, 1);
	assert.equal(first.failures[0].verdict, "brand");
	assert.equal(first.failures[0].evidence, "indirect");
	assert.deepEqual(first.failures[0].usesInSource, ["name"]);
	assert.equal(first.summary.indirectEvidence, 1);
	assert.equal(first.summary.directEvidence, 0);
	// A failure in a file that reads no brand value stays unexplained although it passed in the copy.
	assert.equal(cli({ ...report, success: false, numTotalTests: 2, numPassedTests: 0, testResults: [failed(name, "logout usage"), failed(other, "plain case")] }).status, 1);
	const second = JSON.parse(readFileSync(out));
	assert.equal(second.failures.find((failure) => failure.file.endsWith("plain.ts")).verdict, "NOT EXPLAINED");
	assert.equal(second.summary.unexplained, 1);
}));

test("an assertion message that shows this brand's value is direct evidence; a stack path is not", () => fixture(({ root, report, cli, out }) => {
	mkdirSync(join(root, "packages/engine/test"), { recursive: true });
	const name = join(realpathSync(root), "packages/engine/test/folder.ts");
	writeFileSync(name, 'expect(dir).toBe(join(home, ".pi", "agent"));');
	writeFileSync(join(root, "upstream.json"), JSON.stringify({ ...report, testResults: [{ name, status: "passed", assertionResults: [{ fullName: "folder", status: "passed" }] }] }));
	const result = (message) => ({ ...report, success: false, numPassedTests: 0, testResults: [{ name, status: "failed", assertionResults: [{ fullName: "folder", status: "failed", failureMessages: [message] }] }] });
	assert.equal(cli(result("AssertionError: expected '/home/.engine/agent' to be '/home/.pi/agent'\n    at " + name + ":1:1")).status, 0);
	assert.equal(JSON.parse(readFileSync(out)).failures[0].evidence, "direct");
	// The checkout folder is named like the brand: its appearance in a stack frame is no direct evidence.
	assert.equal(cli(result("AssertionError: expected true to be false\n    at " + name + ":1:1")).status, 0);
	assert.equal(JSON.parse(readFileSync(out)).failures[0].evidence, "indirect");
}));

test("a failed run without any recorded failure is unexplained; recorded assertion failures add no run entry", () => fixture(({ report, cli, out }) => {
	assert.equal(cli({ ...report, success: false, numFailedTestSuites: 1 }).status, 1);
	assert.ok(JSON.parse(readFileSync(out)).failures.some((failure) => failure.file === "(run)"));
}));

test("Socket dump changes match but merged results retain their counts and failures", () => fixture(({ root, report, cli, out }) => {
	const name = (extra) => `lost terminal stdout Socket{ connecting: false, _events: { end: [Function onReadableStreamEnd]${extra} }, _readableState: ReadableState{ buffer: [] } }`;
	const result = (names) => ({ ...report, testResults: [{ ...report.testResults[0], assertionResults: names.map(([extra, status]) => ({ fullName: name(extra), status, failureMessages: ["unrelated failure"] })) }] });
	writeFileSync(join(root, "upstream.json"), JSON.stringify(result([[", unpipe: undefined", "passed"]])));
	assert.equal(cli(result([["", "passed"]])).status, 0);
	writeFileSync(join(root, "upstream.json"), JSON.stringify(result([[", unpipe: undefined", "passed"], [", unpipe: null", "passed"]])));
	assert.equal(cli(result([["", "passed"]])).status, 1);
	assert.match(JSON.parse(readFileSync(out)).failures[0].message, /copy: 2.*here: 1/);
	assert.equal(cli(result([["", "passed"], [", unpipe: false", "failed"]])).status, 1);
	const failures = JSON.parse(readFileSync(out)).failures;
	assert.equal(failures.length, 1);
	assert.equal(failures[0].test, name(", unpipe: false"));
	assert.equal(failures[0].passedUnderUpstreamBrand, true);
	// The same merged failure is judged as brand-related when direct evidence exists.
	const branded = result([["", "passed"], [", unpipe: false", "failed"]]);
	branded.testResults[0].assertionResults[1].failureMessages = ["expected pi but received engine"];
	assert.equal(cli(branded).status, 0);
	assert.equal(JSON.parse(readFileSync(out)).failures[0].verdict, "brand");
}));
