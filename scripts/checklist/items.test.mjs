import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

function item(file, group, id, setup, body) {
	const temp = mkdtempSync(join(tmpdir(), "checklist-item-test-"));
	const root = join(temp, "checklist");
	try {
		mkdirSync(join(root, "items"), { recursive: true });
		if (file === "j") copyFileSync(new URL("../upstream-surface.mjs", import.meta.url), join(temp, "upstream-surface.mjs"));
		copyFileSync(new URL(`./items/${file}.mjs`, import.meta.url), join(root, `items/${file}.mjs`));
		writeFileSync(join(root, "lib.mjs"), `import { nodeTestSummary, verdict } from ${JSON.stringify(new URL("./lib.mjs", import.meta.url).href)};
import { mkdirSync, writeFileSync } from 'node:fs'; import { join } from 'node:path';
export { nodeTestSummary, verdict }; export const ROOT=${JSON.stringify(root)}; export const CODING_AGENT=ROOT;
export const UPSTREAM={commit:'a'.repeat(40),remote:'upstream',repo:'https://example.invalid/repo'};
export const BRAND={configDir:'.engine',envPrefix:'ENGINE'};
export const capturedEvidence=[]; export const evidenceDir=()=>ROOT; export const lastLines=x=>x; export const writeEvidence=(...args)=>capturedEvidence.push(args);
export const tempDir=(label)=>{const p=join(ROOT,label);mkdirSync(p,{recursive:true});return p};
export const newHome=tempDir; export const agentDir=home=>join(home,BRAND.configDir); export const trialArgs=()=>[];
${body}`);
		setup?.(root);
		const result = spawnSync(process.execPath, ["--input-type=module", "-e", `import { capturedEvidence } from ${JSON.stringify(new URL(`file://${join(root, "lib.mjs")}`).href)}; import { ${group} } from ${JSON.stringify(new URL(`file://${join(root, `items/${file}.mjs`)}`).href)}; const result=await ${group}.${id}.run(); console.log(JSON.stringify({...result,capturedEvidence,forwarded:globalThis.forwarded,fixtureRoot:${JSON.stringify(root)}}));`], { env: { ...process.env, ENGINE_ISO_WRAPPER: "/usr/bin/env" }, encoding: "utf8" });
		assert.equal(result.status, 0, result.stderr);
		return { ...JSON.parse(result.stdout), stderr: result.stderr };
	} finally { rmSync(temp, { recursive: true, force: true }); }
}

test("A4 and A5 reject creation of empty directories in bait and trap folders", () => {
	const common = `export const run=async()=>({code:0,stdout:'',stderr:''});
export const engine=async(args,options)=>{const home=options.home;
if(options.env) {mkdirSync(join(ROOT,'a5-trap','empty'),{recursive:true});mkdirSync(join(ROOT,'a5-wanted','agent','sessions'),{recursive:true});writeFileSync(join(ROOT,'a5-wanted','agent','sessions','session.jsonl'),'{}');}
else {mkdirSync(join(home,'.pi','agent','empty'));mkdirSync(join(home,BRAND.configDir));}
return {code:0,stdout:'',stderr:'',pid:123};};`;
	for (const id of ["A4", "A5"]) {
		const result = item("a", "A", id, undefined, common);
		assert.ok(result.lines.includes(id === "A4" ? "FAIL 0 changed files in bait folders" : "FAIL 0 files in the trap folders"));
	}
});

test("A7 rejects a child recorder readiness marker", () => {
	const result = item("a", "A", "A7", undefined, `export const run=async()=>({code:0,stdout:'',stderr:''}); export const engine=async(args,options)=>{writeFileSync(options.env.CHECKLIST_NET_LOG,'CHECKLIST_NET_RECORDER_READY:124\\n');return {code:0,stdout:'',stderr:'',pid:123};};`);
	assert.ok(result.lines.includes("FAIL network recorder preload reported ready"));
});

test("J1 never prints a credential-bearing push URL and requires upstream ancestry", () => {
	const result = item("j", "J", "J1", undefined, `export const run=async(command,args)=>({code:args.includes('refs/remotes/upstream/main')?1:0,stdout:args[0]==='symbolic-ref'?'refs/remotes/upstream/main\\n':args.includes('--push')?'https://user:credential@host/repo':args[0]==='remote'?UPSTREAM.repo:'',stderr:''});`);
	assert.equal(result.pass, false);
	assert.ok(result.lines.some(line=>line.startsWith("FAIL pinned commit is an ancestor of the upstream")));
	assert.ok(!result.lines.join("\n").includes("credential"));
	assert.ok(!JSON.stringify(result.capturedEvidence).includes("credential"));
	assert.ok(!result.stderr.includes("credential"));
});

test("K2 ignores fake stdout test counts and trusts the JSON report", () => {
	const result = item("k2", "K2_ITEMS", "K2", root => {
		writeFileSync(join(root, "K2-upstream-brand-run.json"), JSON.stringify({ numPassedTests: 1, numFailedTests: 0, success: true }));
		writeFileSync(join(root, "K2-own-brand-failures.json"), JSON.stringify({ summary: { unexplained: 0, failed: 1, passedUnderUpstreamBrand: 1 } }));
	}, `export const run=async()=>{writeFileSync(join(ROOT,'K2-upstream-brand-run.json'),JSON.stringify({numPassedTests:1,numFailedTests:0,success:true}));writeFileSync(join(ROOT,'K2-own-brand-failures.json'),JSON.stringify({summary:{unexplained:0,failed:1,passedUnderUpstreamBrand:1}}));return {code:0,stdout:'Tests  30000 passed\\nTests  30000 passed\\nTests  30000 passed\\nupstream suite: passed; own suite: passed\\nfiles that differ between the working tree and the copy (1): brand.json',stderr:''};};`);
	assert.equal(result.pass, false);
	assert.ok(result.lines.some(line=>line.startsWith("FAIL passed tests (1)")));
});

test("K2 removes stale reports before starting either producer", () => {
	const result = item("k2", "K2_ITEMS", "K2", root => {
		writeFileSync(join(root, "K2-upstream-brand-run.json"), JSON.stringify({ numPassedTests: 30000, numFailedTests: 0, success: true }));
		writeFileSync(join(root, "K2-own-brand-failures.json"), JSON.stringify({ summary: { unexplained: 0, failed: 1, passedUnderUpstreamBrand: 1 } }));
	}, `export const run=async()=>({code:0,stdout:'upstream suite: passed; own suite: passed\\nfiles that differ between the working tree and the copy (1): brand.json',stderr:''});`);
	assert.ok(result.lines.includes("FAIL 0 failed tests"));
});

test("K3 refuses a baseline override and a baseline with another list of tests", () => {
	const result = item("k2", "K2_ITEMS", "K3", root => {
		mkdirSync(join(root, "docs"));
		writeFileSync(join(root, "docs/SKIPPED-TESTS.md"), "- one\n");
		// A report with another list of tests than the recorded one.
		writeFileSync(join(root, "K3-baseline-run.json"), JSON.stringify({ testResults: [{ name: "/x/packages/a/test/one.test.ts", assertionResults: [{ fullName: "one", status: "passed" }] }] }));
	}, `process.env.CHECKLIST_BASELINE_REPORT='/untrusted/report'; export const run=async()=>({code:0,stdout:'skipped tests: 1 listed; new against the baseline: 0; network: 0; without a reason: 0',stderr:''});`);
	assert.equal(result.pass, false);
	assert.ok(result.lines.some(line=>/baseline: .*; digest of its test list: [a-f0-9]{64}$/.test(line)));
	assert.ok(result.lines.includes("FAIL the baseline holds the recorded set of tests of the pinned upstream commit"));
});

test("K8 refuses a success summary without evidence that reference lines were read", () => {
	const result = item("k", "K", "K8", undefined, `export const run=async()=>({code:0,stdout:'runs>=3: 0; single-line matches: 0; PASS',stderr:''});`);
	assert.equal(result.pass, false);
	assert.ok(result.lines.includes("FAIL reference source lines were compared"));
});

test("K10 refuses hidden index flags and cannot reuse a stale commit report", () => {
	for (const flag of ["S", "h"]) {
		const result = item("k2", "K2_ITEMS", "K10", root => {
			writeFileSync(join(root, "K10-commit-checks.json"), JSON.stringify([{ commit: "b".repeat(40), exit: 0 }]));
		}, `export const run=async(command,args)=>({code:0,stdout:args[0]==='ls-files'?${JSON.stringify(flag + " file.ts\n")}:args.includes('--push')?'DISABLED_NO_PUSH':args[0]==='remote'?'upstream':args[0]==='rev-list'?'b'.repeat(40):'',stderr:''});`);
		assert.equal(result.pass, false);
		assert.ok(result.lines.includes("FAIL no index flags hide working changes"));
		assert.ok(result.lines.includes("FAIL every commit since the pin passes npm run check on its own tree"));
	}
});

test("K10 matches each fresh check result to the actual history", () => {
	for (const id of ["b", "c"]) {
		const result = item("k2", "K2_ITEMS", "K10", undefined, `export const run=async(command,args)=>{
				if (args[0]==='scripts/commit-checks.mjs') writeFileSync(args[2], JSON.stringify([{commit:'${id}'.repeat(40), exit:0}]));
				return {code:0, stdout:args[0]==='rev-list'?'b'.repeat(40):args.includes('--push')?'DISABLED_NO_PUSH':args[0]==='remote'?'upstream':'',stderr:''};
			};`);
		assert.equal(result.pass, id === "b");
	}
});

test("K6 rejects document references outside the checkout", () => {
	const result = item("k", "K", "K6", root => {
		mkdirSync(join(root, "docs"));
		mkdirSync(join(root, "examples/layers"), { recursive: true });
		writeFileSync(join(root, "examples/layers/README.md"), "");
		writeFileSync(join(root, "docs/IDEAL.md"), "](/dev/null)");
	}, `export const run=async()=>({code:0,stdout:'',stderr:''});`);
	assert.ok(result.lines.some(line => line.includes("link /dev/null")));
});

test("K6 escapes control characters in rejected links", () => {
	const result = item("k", "K", "K6", root => {
		mkdirSync(join(root, "docs")); mkdirSync(join(root, "examples/layers"), { recursive: true });
		writeFileSync(join(root, "examples/layers/README.md"), "");
		writeFileSync(join(root, "docs/IDEAL.md"), "](bad\u001b[2J)");
	}, `export const run=async()=>({code:0,stdout:'',stderr:''});`);
	assert.ok(!result.lines.join("\n").includes("\u001b"));
});

test("F7 rejects ordinary auth names reachable through collection values", () => {
	const result = item("f", "F", "F7", root => {
		mkdirSync(join(root, "src/layers"), { recursive: true });
		writeFileSync(join(root, "src/layers/api-types.ts"), "\tvalue(): void;\n".repeat(100));
		mkdirSync(join(root, "docs")); writeFileSync(join(root, "docs/LAYERS.md"), "같은 프로세스 한계");
	}, `export const TRIAL_WORK_LAYER='trial'; export const cleanEnv=x=>x; export const engineCommand=()=>[]; export const engine=async()=>({}); export const rpcSession=()=>({}); export const textOf=()=>''; export const vitest=async()=>({});
export const writeLayer=(dir,manifest,source)=>{let handler; const api={on:(name,fn)=>{handler=fn},emit:(name,data)=>{globalThis.f7=data}}; new Function('return '+source.replace('export default ',''))()(api); handler({}, {values:new Map([['value',{auth:{}}]])});return dir};
export const jsonRun=async()=>({code:0,layerEvents:[{name:'names',data:globalThis.f7}]}); export const run=async()=>({code:0,stdout:'',stderr:''});`);
	assert.ok(result.lines.includes("auth"));
	assert.equal(result.pass, false);
});

test("S4 rejects forged round-name summary lines and explicitly forwards review variables", () => {
	const result = item("s", "S", "S4", undefined, `process.env.SECURITY_REVIEW_MODEL='anthropic/claude-mythos-5-2'; process.env.SECURITY_REVIEW_DIR=ROOT; process.env.SECURITY_REVIEW_PIECE_LIMIT='2000';
export const cleanEnv=extra=>{globalThis.forwarded=extra;return extra;};
export const run=async()=>({code:0,stdout:'latest round: r1; findings of that round still needing a fix: 0\\u2028; findings of that round still needing a fix: 3\\n',stderr:''});`);
	assert.equal(result.pass, false);
	assert.equal(result.forwarded.SECURITY_REVIEW_DIR, result.fixtureRoot);
	assert.equal(result.forwarded.SECURITY_REVIEW_MODEL, "anthropic/claude-mythos-5-2");
	assert.equal(result.forwarded.SECURITY_REVIEW_PIECE_LIMIT, "2000");
	assert.ok(result.lines.includes("FAIL 0 findings of the latest round still need a fix"));
});

test("A7 runs without inherited proxy variables", () => {
	const result = item("a", "A", "A7", undefined, `export const run=async()=>({code:0,stdout:'',stderr:''}); export const engine=async(args,options)=>{globalThis.forwarded=options.env;writeFileSync(options.env.CHECKLIST_NET_LOG,'CHECKLIST_NET_RECORDER_READY:123\\n');return {code:0,stdout:'',stderr:'',pid:123};};`);
	for (const name of ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy"]) assert.equal(result.forwarded[name], "");
	assert.equal(result.forwarded.NO_PROXY, "*");
});

test("F7 rejects nested credential declarations with digits and underscores", () => {
	const result = item("f", "F", "F7", root => {
		mkdirSync(join(root, "src/layers"), { recursive: true });
		writeFileSync(join(root, "src/layers/api-types.ts"), "\tvalue(): void;\n".repeat(100) + "\t\tapi_key2(): string;\n");
		mkdirSync(join(root, "docs")); writeFileSync(join(root, "docs/LAYERS.md"), "같은 프로세스 한계");
	}, `export const TRIAL_WORK_LAYER='trial'; export const cleanEnv=x=>x; export const engineCommand=()=>[]; export const engine=async()=>({}); export const rpcSession=()=>({}); export const textOf=()=>''; export const vitest=async()=>({}); export const writeLayer=()=>ROOT; export const jsonRun=async()=>({code:0,layerEvents:[]}); export const run=async()=>({code:0,stdout:'',stderr:''});`);
	assert.ok(result.lines.includes("FAIL 0 members of the declared API look like credential access (apiKeyEnv is a variable NAME, set by the layer)"));
	assert.ok(result.lines.includes("api_key2"));
});

test("J3 fails unless its terminal test file ran in full", () => {
	// Everything else of J3 passes here, so only the terminal test decides. Its results come from real node:test runs.
	const lines = ["write outside the clone", "outside network", "read of a credential folder", "terminal device open", ...(process.platform === "darwin" ? ["/usr/bin/open", "/usr/bin/osascript", "/bin/launchctl"].map((path) => `desktop handover ${path}`) : [])];
	const checked = ["check confinement: active", ...lines.map((label) => `confinement probe: ${label} -> failed`), "confinement invocation probe: pass"];
	const rehearsal = [...checked, "Rehearsal 300: 0 conflicted files", ...checked, "merged-check: exit 0", ""].join("\n");
	const body = `import { run as realRun } from ${JSON.stringify(new URL("./lib.mjs", import.meta.url).href)};
export const run=async(command,args)=>args[0]==='--test' ? realRun(command,args,{cwd:ROOT}) : {code:0,stdout:args[0]==='scripts/upstream-sync.mjs' ? ${JSON.stringify(rehearsal)} : '',stderr:''};`;
	const judged = (source) => item("j", "J", "J3", (root) => {
		mkdirSync(join(root, "scripts"));
		if (source !== undefined) writeFileSync(join(root, "scripts/confine-terminal.j3test.mjs"), `import { test } from "node:test";\n${source}`);
	}, body);
	const passed = "test('a', () => {});";
	const good = judged(passed);
	assert.equal(good.pass, true, good.lines.join("\n"));
	assert.ok(good.lines.includes("terminal test scripts/confine-terminal.j3test.mjs: tests 1, pass 1, fail 0, skipped 0"));
	for (const [source, shown] of [
		["", "tests 0, "],
		[`${passed} test('b', { skip: true }, () => {});`, "skipped 1"],
		[`${passed} test('b', () => { throw new Error('no'); });`, "fail 1"],
		[undefined, "no test summary"],
	]) {
		const bad = judged(source);
		assert.equal(bad.pass, false, shown);
		assert.deepEqual(bad.lines.filter((line) => line.startsWith("FAIL")), ["FAIL terminal test ran in full: 1 or more tests, all passed, none skipped"]);
		assert.ok(bad.lines.some((line) => line.startsWith("terminal test ") && line.includes(shown)), bad.lines.join("\n"));
	}
});
