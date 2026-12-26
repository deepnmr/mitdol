import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";

function fixture(run) {
	const parent = mkdtempSync(join(tmpdir(), "skipped-test-"));
	const root = join(parent, "checkout");
	try {
		mkdirSync(join(root, "scripts"), { recursive: true }); mkdirSync(join(root, "docs"));
		mkdirSync(join(root, "packages/a/test"), { recursive: true });
		writeFileSync(join(root, "packages/a/test/x.ts"), "test.skip('case',()=>{});");
		for (const name of ["skipped-tests.mjs", "network-tests.mjs", "test-names.mjs"]) copyFileSync(new URL(`./${name}`, import.meta.url), join(root, "scripts", name));
		writeFileSync(join(root, "scripts/network-tests.json"), JSON.stringify({ tests: [{ file: "packages/a/test/live.ts", fullName: "suite live" }] }));
		writeFileSync(join(root, "scripts/skipped-tests.allow.json"), "[]");
		const report = (name, status = "passed") => ({ testResults: [{ name: join(root, "packages/a/test/x.ts"), assertionResults: [{ fullName: name, status }] }] });
		const cli = (current, baseline) => {
			writeFileSync(join(root, "current.json"), JSON.stringify(current)); writeFileSync(join(root, "baseline.json"), JSON.stringify(baseline));
			return spawnSync(process.execPath, [join(root, "scripts/skipped-tests.mjs"), "--report", join(root, "current.json"), "--baseline", join(root, "baseline.json"), "--write"], { encoding: "utf8" });
		};
		run({ root, report, cli });
	} finally { rmSync(parent, { recursive: true, force: true }); }
}

test("missing baseline tests fail and network exceptions require exact file and full name", () => fixture(({ report, cli }) => {
	assert.equal(cli({ testResults: [] }, report("case")).status, 1);
	assert.equal(cli(report("suite live", "skipped"), report("suite live")).status, 1);
	assert.equal(cli(report("prefix suite live", "skipped"), report("prefix suite live")).status, 1);
}));

test("report source paths reject traversal and directories", () => fixture(({ root, report, cli }) => {
	const outside = join(root, "../outside.ts");
	assert.notEqual(dirname(outside), resolve(tmpdir()), "the outside file belongs in the private folder of this test");
	writeFileSync(outside, "real existing outside source", { flag: "wx" });
	for (const name of ["../../outside.ts", join(root, "packages/a/test")]) {
		const current = report("case", "skipped"); current.testResults[0].name = name;
		const result = cli(current, { testResults: [] });
		assert.equal(result.status, 1);
		assert.match(result.stderr, /Invalid test report path|regular file inside checkout/);
	}
}));

test("rename allowances must be one-to-one and preserve execution counts", () => fixture(({ root, report, cli }) => {
	const allow = (entries) => writeFileSync(join(root, "scripts/skipped-tests.allow.json"), JSON.stringify(entries.map(([from, to]) => ({ file: "packages/a/test/x.ts", from, to, reason: "renamed" }))));
	const reports = (...names) => ({ testResults: names.flatMap((name) => report(name).testResults) });
	allow([["old", "new"]]);
	assert.equal(cli(reports("new"), reports("old")).status, 0);
	assert.equal(cli(reports("new"), reports("old", "old")).status, 1);
	assert.equal(cli(reports("new"), reports("old", "new")).status, 1);
	allow([["old", "new"], ["other", "new"]]);
	assert.equal(cli(reports("new", "new"), reports("old", "other")).status, 1);
	allow([["old", "new"], ["old", "other"]]);
	assert.equal(cli(reports("new", "other"), reports("old")).status, 1);
}));

test("additional skipped project instances cannot borrow one baseline skip", () => fixture(({ report, cli }) => {
	const one = report("case", "skipped");
	const two = { testResults: [...one.testResults, ...one.testResults] };
	assert.equal(cli(two, one).status, 1);
}));

test("write refuses document links, broken links, directories, and escaped parents", () => fixture(({ root, report, cli }) => {
	const outside = join(root, "outside");
	writeFileSync(outside, "unchanged");
	const document = join(root, "docs/SKIPPED-TESTS.md");
	for (const target of [outside, join(root, "missing")]) {
		symlinkSync(target, document);
		assert.notEqual(cli(report("case"), report("case")).status, 0);
		assert.equal(readFileSync(outside, "utf8"), "unchanged");
		rmSync(document);
	}
	mkdirSync(document);
	assert.notEqual(cli(report("case"), report("case")).status, 0);
	rmSync(join(root, "docs"), { recursive: true });
	const other = mkdtempSync(join(tmpdir(), "skipped-outside-"));
	try {
		symlinkSync(other, join(root, "docs"));
		assert.notEqual(cli(report("case"), report("case")).status, 0);
	} finally { rmSync(other, { recursive: true, force: true }); }
}));

test("write refuses multiply linked documents before truncating", () => fixture(({ root, report, cli }) => {
	const outside = join(root, "outside");
	writeFileSync(outside, "unchanged");
	linkSync(outside, join(root, "docs/SKIPPED-TESTS.md"));
	assert.equal(cli(report("case"), report("case")).status, 1);
	assert.equal(readFileSync(outside, "utf8"), "unchanged");
}));

test("Socket dump changes match but two merged baseline results still require two results", () => fixture(({ root, report, cli }) => {
	const name = (extra) => `lost terminal stdout Socket{ connecting: false, _events: { end: [Function onReadableStreamEnd]${extra} }, _readableState: ReadableState{ buffer: [] } }`;
	const one = report(name(""));
	const baseline = report(name(", unpipe: undefined"));
	assert.equal(cli(one, baseline).status, 0);
	// Exercise --check as well as document generation.
	const checked = spawnSync(process.execPath, [join(root, "scripts/skipped-tests.mjs"), "--report", join(root, "current.json"), "--baseline", join(root, "baseline.json"), "--check"], { encoding: "utf8" });
	assert.equal(checked.status, 0, checked.stderr);
	const two = { testResults: [...baseline.testResults, ...report(name(", unpipe: null")).testResults] };
	const missing = cli(one, two);
	assert.equal(missing.status, 1);
	assert.match(missing.stderr, /baseline: 2.*now: 1/);
	assert.equal(cli({ testResults: [...one.testResults, ...report(name(", unpipe: false"), "failed").testResults] }, two).status, 1);
	assert.equal(cli(report("different real title"), baseline).status, 1);
	assert.equal(cli(report("path file:///here/packages/x.ts"), report("path file:///copy/packages/x.ts")).status, 0);
}));
