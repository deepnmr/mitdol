import assert from "node:assert/strict";
import { test } from "node:test";
import { networkFilter, verifyNetworkReport } from "./network-tests.mjs";

test("network filtering requires nonempty exact identities and escapes names", () => {
	for (const tests of [[], [""], [{ file: "packages/a/test/x.ts", fullName: "" }]]) assert.throws(() => networkFilter(tests, true));
	const tests = [{ file: "packages/a/test/x.ts", fullName: "suite network (live).*" }];
	const pattern = new RegExp(networkFilter(tests, true)[1]);
	assert.equal(pattern.test(tests[0].fullName), false);
	assert.equal(pattern.test("prefix " + tests[0].fullName), true);
	assert.equal(pattern.test("suite network liveX"), true);
	const report = { numPassedTests: 1, testResults: [{ name: "/checkout/" + tests[0].file, assertionResults: [{ fullName: tests[0].fullName, status: "skipped" }] }] };
	assert.doesNotThrow(() => verifyNetworkReport(report, tests, "/checkout"));
	assert.throws(() => verifyNetworkReport({ ...report, numPassedTests: 0 }, tests), /no passing/);
	assert.throws(() => verifyNetworkReport({ ...report, testResults: [{ ...report.testResults[0], name: "/checkout/packages/b/test/x.ts" }] }, tests, "/checkout"), /exact/);
	assert.throws(() => verifyNetworkReport({ ...report, testResults: [] }, tests), /missing/);
});

test("network report identities are relative to the actual checkout root", () => {
	const tests = [{ file: "packages/a/test/x.ts", fullName: "network" }];
	const report = (name) => ({ numPassedTests: 1, testResults: [{ name, assertionResults: [{ fullName: "network", status: "skipped" }] }] });
	assert.throws(() => verifyNetworkReport(report("/checkout/vendor/packages/a/test/x.ts"), tests, "/checkout"), /exact/);
	assert.doesNotThrow(() => verifyNetworkReport(report("/parent/packages/checkout/packages/a/test/x.ts"), tests, "/parent/packages/checkout"));
});
