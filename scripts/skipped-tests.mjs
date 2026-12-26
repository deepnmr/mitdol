// The list of tests that did not run (docs/SKIPPED-TESTS.md), made from the machine-readable result of a full
// run, with the reason read from each test file's own skip condition.
//
//   node scripts/skipped-tests.mjs --report <vitest-json> --baseline <vitest-json of upstream at the pin> --write|--check
//
// --check exits 1 when the document differs from what the reports give, when a skipped test has no reason, or
// when a test is skipped that the baseline ran (other than the ones scripts/network-tests.json names).

import { closeSync, constants, existsSync, fstatSync, ftruncateSync, lstatSync, openSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";
import { normalizeTestName } from "./test-names.mjs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const option = (name) => {
	const index = process.argv.indexOf(name);
	return index >= 0 ? process.argv[index + 1] : undefined;
};
const mode = process.argv.find((argument) => argument === "--write" || argument === "--check");
const reportPath = option("--report");
const baselinePath = option("--baseline");
if (mode === undefined || reportPath === undefined || baselinePath === undefined) {
	console.error("Usage: skipped-tests.mjs --report <json> --baseline <json> --write|--check");
	process.exit(2);
}
const DOCUMENT = join(root, "docs/SKIPPED-TESTS.md");
const network = JSON.parse(readFileSync(join(root, "scripts/network-tests.json"), "utf8")).tests;
const allowed = JSON.parse(readFileSync(join(root, "scripts/skipped-tests.allow.json"), "utf8"));

/** Path of a test file inside the checkout, whatever folder the run happened in. */
function relative(name) {
	if (name.split(/[\\/]/).includes("..")) throw new Error("Invalid test report path");
	const index = name.search(/\/(?:packages|apps|scripts)\//);
	const file = index >= 0 ? name.slice(index + 1) : name;
	if (isAbsolute(file) || !resolve(root, file).startsWith(resolve(root) + sep)) throw new Error("Test report path escapes checkout");
	return file;
}

const fullName = normalizeTestName;

function networkTest(file, name) {
	return network.some((entry) => entry.file === file && entry.fullName === name);
}

/**
 * Tests of a report that did not run, as `file\nfull name`, with their state and how many times they were
 * skipped: a test file that belongs to several test projects is run, and so skipped, once per project.
 */
function notRun(path) {
	const tests = new Map();
	for (const file of JSON.parse(readFileSync(path, "utf8")).testResults) {
		for (const test of file.assertionResults) {
			if (test.status === "passed" || test.status === "failed") continue;
			const key = `${relative(file.name)}\n${fullName(test.fullName)}`;
			tests.set(key, { status: test.status, times: (tests.get(key)?.times ?? 0) + 1 });
		}
	}
	return tests;
}

function total(tests) {
	let sum = 0;
	for (const entry of tests.values()) sum += entry.times;
	return sum;
}

/** The skip conditions written in a test file, in the order they appear. */
function conditionsOf(file) {
	const path = join(root, file);
	if (!existsSync(path)) return [];
	if (!lstatSync(path).isFile() || !realpathSync(path).startsWith(realpathSync(root) + sep)) throw new Error("Test report source must be a regular file inside checkout");
	const source = readFileSync(path, "utf8");
	const found = [];
	for (const match of source.matchAll(/\.(skipIf|runIf)\(((?:[^()]|\((?:[^()]|\([^()]*\))*\))*)\)/g)) {
		found.push(`${match[1]}(${match[2].replace(/\s+/g, " ").trim()})`);
	}
	if (/\b(?:describe|it|test)\.skip\(/.test(source)) found.push("skip (unconditional in the file)");
	if (/\b(?:it|test)\.todo\(/.test(source)) found.push("todo (not written yet)");
	if (/\b(?:ctx|context|t)\.skip\(/.test(source)) found.push("skipped from inside the test at run time");
	return [...new Set(found)];
}

const skipped = notRun(reportPath);
const baseline = notRun(baselinePath);
const groups = new Map();
const withoutReason = [];
const newSkips = [];
let newSkipTimes = 0;
let networkTimes = 0;
for (const [key, { status, times }] of skipped) {
	const [file, name] = key.split("\n");
	// The named test exactly: its full name is the title, or ends with the title after the names of its groups.
	const byNetwork = networkTest(file, name);
	const conditions = conditionsOf(file);
	let reason;
	if (byNetwork) reason = "needs outbound network; the run blocks it (scripts/network-tests.json). Runs and passes without the block.";
	else if (status === "todo") reason = "todo (not written yet)";
	else if (conditions.length > 0) reason = conditions.join(" ; ");
	else {
		reason = "(no skip condition found in the file)";
		withoutReason.push(key);
	}
	if (byNetwork) networkTimes += times;
	else if (times > (baseline.get(key)?.times ?? 0)) {
		newSkips.push(key);
		newSkipTimes += times - (baseline.get(key)?.times ?? 0);
	}
	const group = `${file}\n${reason}`;
	groups.set(group, [...(groups.get(group) ?? []), times === 1 ? name : `${name} (${times}번)`]);
}

const sections = [...groups.entries()]
	.sort(([a], [b]) => (a < b ? -1 : 1))
	.map(([group, names]) => {
		const [file, reason] = group.split("\n");
		return `### \`${file}\` (${names.length})\n\n이유: ${reason}\n\n${names.sort().map((name) => `- ${name}`).join("\n")}\n`;
	});
const skippedTimes = total(skipped);
const document = `# 건너뛴 시험 (SKIPPED-TESTS)

이 문서는 전체 시험의 결과 파일에서 생성한다(\`node scripts/skipped-tests.mjs --write\`). 손으로 고치지 않는다.

- 돌지 않은 시험: ${skippedTimes}건 (서로 다른 시험 ${skipped.size}개, 파일과 이유 묶음 ${groups.size}개). 한 시험 파일이 여러 시험 묶음에 속하면 묶음마다 한 번씩 세고, 목록에는 "(N번)"으로 적는다.
- 기준선(상류 pi 를 고정 커밋에서 같은 조건으로 돌린 것)에서도 돌지 않은 시험: ${skippedTimes - newSkipTimes - networkTimes}건
- 기준선에서는 돌았는데 여기서는 돌지 않은 시험: ${newSkipTimes + networkTimes}건. 그 가운데 바깥 네트워크가 필요해서 뺀 것 ${networkTimes}건, 그 밖 ${newSkipTimes}건.
- 이유를 찾지 못한 시험: ${withoutReason.length}건

이유는 각 시험 파일에 적힌 건너뛰기 조건을 그대로 옮긴 것이다. 대부분은 실제 서비스 키가 있어야 도는 시험(\`skipIf(!process.env....)\`)과 다른 운영체제용 시험이다. 우리가 더한 건너뜀은 없다.

${sections.join("\n")}`;

const problems = [];
const executed = (path) => {
	const tests = new Map();
	for (const file of JSON.parse(readFileSync(path, "utf8")).testResults) for (const test of file.assertionResults) {
		if (!["passed", "failed"].includes(test.status)) continue;
		const key = `${relative(file.name)}\n${fullName(test.fullName)}`;
		tests.set(key, (tests.get(key) ?? 0) + 1);
	}
	return tests;
};
const currentExecuted = executed(reportPath);
const baselineExecuted = executed(baselinePath);
const replacements = new Map();
const targets = new Set();
for (const entry of allowed) {
	if (typeof entry.file !== "string" || typeof entry.from !== "string" || typeof entry.to !== "string" || !entry.to || typeof entry.reason !== "string" || !entry.reason.trim()) throw new Error("Invalid test rename allowance");
	const from = `${entry.file}\n${entry.from}`;
	const to = `${entry.file}\n${entry.to}`;
	if (replacements.has(from) || targets.has(to) || baselineExecuted.has(to) || baseline.has(to)) throw new Error("Test rename allowances must be one-to-one and target a new name");
	replacements.set(from, to);
	targets.add(to);
}
const required = new Map();
for (const [key, count] of baselineExecuted) {
	const [file, name] = key.split("\n");
	if (networkTest(file, name)) continue;
	const target = replacements.get(key) ?? key;
	required.set(target, (required.get(target) ?? 0) + count);
}
for (const [key, count] of required) {
	if ((currentExecuted.get(key) ?? 0) < count) problems.push(`Baseline test missing or no longer executed: ${key.replace("\n", " > ")}; baseline: ${count}; now: ${currentExecuted.get(key) ?? 0}`);
}
// A failed merged result must not borrow a passing sibling's result.
const passed = (path) => {
	const counts = new Map();
	for (const file of JSON.parse(readFileSync(path, "utf8")).testResults) for (const test of file.assertionResults) {
		if (test.status !== "passed") continue;
		const key = `${relative(file.name)}\n${fullName(test.fullName)}`;
		counts.set(key, (counts.get(key) ?? 0) + 1);
	}
	return counts;
};
const currentPassed = passed(reportPath);
for (const [key, count] of passed(baselinePath)) {
	const [file, name] = key.split("\n");
	if (networkTest(file, name)) continue;
	const target = replacements.get(key) ?? key;
	if ((currentPassed.get(target) ?? 0) < count && (currentExecuted.get(target) ?? 0) >= count) problems.push(`Baseline passing test now failed: ${target.replace("\n", " > ")}; baseline passed: ${count}; now: ${currentPassed.get(target) ?? 0}`);
}
if (withoutReason.length > 0) problems.push(`${withoutReason.length} skipped tests have no reason, e.g. ${withoutReason[0].replace("\n", " > ")}`);
if (newSkips.length > 0) problems.push(`${newSkips.length} tests ran at the baseline but not here, e.g. ${newSkips[0].replace("\n", " > ")}`);
if (mode === "--write") {
	if (!realpathSync(dirname(DOCUMENT)).startsWith(realpathSync(root) + sep)) throw new Error("Document parent escapes checkout");
	const stat = lstatSync(DOCUMENT, { throwIfNoEntry: false });
	if (stat && !stat.isFile()) throw new Error("Document must be a regular file");
	const fd = openSync(DOCUMENT, constants.O_WRONLY | constants.O_CREAT | constants.O_NOFOLLOW | constants.O_NONBLOCK, 0o644);
	try {
		const opened = fstatSync(fd);
		const actual = realpathSync(DOCUMENT);
		const current = lstatSync(actual);
		if (!opened.isFile() || opened.nlink !== 1 || !actual.startsWith(realpathSync(root) + sep) || current.dev !== opened.dev || current.ino !== opened.ino) throw new Error("Document must be a single regular file inside checkout");
		ftruncateSync(fd, 0);
		writeFileSync(fd, document);
	} finally { closeSync(fd); }
	console.log(`skipped tests: ${skippedTimes} listed; new against the baseline: ${newSkipTimes}; network: ${networkTimes}; without a reason: ${withoutReason.length}`);
} else if (!existsSync(DOCUMENT) || readFileSync(DOCUMENT, "utf8") !== document) {
	problems.push("docs/SKIPPED-TESTS.md differs from the reports: run --write");
} else {
	console.log(`skipped tests: ${skippedTimes} listed; new against the baseline: ${newSkipTimes}; network: ${networkTimes}; without a reason: ${withoutReason.length}`);
}
for (const problem of problems) console.error(problem);
process.exit(problems.length === 0 ? 0 : 1);
