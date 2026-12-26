import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

test("upstream report path is absolute and stale contents are removed before running tests", () => {
	const source = readFileSync(new URL("./test.mjs", import.meta.url), "utf8");
	assert.match(source, /const report = resolve\(process\.env\.TEST_JSON_REPORT/);
	const removed = source.indexOf('rmSync(report, { force: true })');
	const applied = source.indexOf('const applied = await run');
	assert.ok(removed >= 0);
	assert.ok(applied >= 0);
	assert.ok(removed < applied);
});
