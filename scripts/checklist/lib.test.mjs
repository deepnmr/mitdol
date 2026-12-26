import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { cleanEnv, cleanup, run } from "./lib.mjs";

test("cleanEnv supplies a new home when none is explicitly requested", (t) => {
	t.after(cleanup);
	assert.notEqual(cleanEnv().HOME, process.env.HOME);
	assert.equal(cleanEnv({ HOME: "explicit-home" }).HOME, "explicit-home");
});

test("wildcard environments exclude credentials unless explicitly named", () => {
	for (const name of ["CHECKLIST_AUTH", "SECURITY_REVIEW_CREDENTIAL", "LC_TOKEN", "CHECKLIST_API_KEY", "CHECKLIST_GH_PAT", "CHECKLIST_PASSWD", "SECURITY_REVIEW_COOKIE", "CHECKLIST_PRIVATE_URL"]) {
		const result = spawnSync(process.execPath, ["--input-type=module", "-e", `import { cleanEnv } from ${JSON.stringify(new URL("./lib.mjs", import.meta.url).href)}; console.log(JSON.stringify([cleanEnv()[${JSON.stringify(name)}] ?? null, cleanEnv({[${JSON.stringify(name)}]: 'explicit'})[${JSON.stringify(name)}]]))`], { env: { ...process.env, [name]: "canary" }, encoding: "utf8" });
		assert.equal(result.status, 0, result.stderr);
		assert.deepEqual(JSON.parse(result.stdout), [null, "explicit"], name);
	}
});

test("run defaults to an isolated home even outside the checklist runner", async (t) => {
	t.after(cleanup);
	const result = await run(process.execPath, ["-e", "console.log(process.env.HOME)"]);
	assert.equal(result.code, 0);
	assert.notEqual(result.stdout.trim(), process.env.HOME);
});

test("evidence writes replace a planted link without changing its target", () => {
	const root = mkdtempSync(join(tmpdir(), "checklist-evidence-"));
	try {
		const evidence = join(root, "evidence"), outside = join(root, "outside");
		mkdirSync(evidence, { mode: 0o700 });
		writeFileSync(outside, "unchanged");
		symlinkSync(outside, join(evidence, "G1-transcript.txt"));
		const result = spawnSync(process.execPath, ["--input-type=module", "-e", `import {writeEvidence} from ${JSON.stringify(new URL("./lib.mjs", import.meta.url).href)};writeEvidence('G1-transcript.txt','evidence')`], { env: { ...process.env, CHECKLIST_EVIDENCE_DIR: evidence }, encoding: "utf8" });
		assert.equal(result.status, 0, result.stderr);
		assert.equal(readFileSync(outside, "utf8"), "unchanged");
		assert.equal(readFileSync(join(evidence, "G1-transcript.txt"), "utf8"), "evidence");
	} finally { rmSync(root, { recursive: true, force: true }); }
});
