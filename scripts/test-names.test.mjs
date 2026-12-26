import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeTestName } from "./test-names.mjs";

test("real Socket dump state does not change a test name", () => {
	const name = (unpipe) => `lost terminal stdout Socket{ connecting: false, _events: { end: [Function onReadableStreamEnd]${unpipe} }, _readableState: ReadableState{ buffer: [] } }`;
	assert.equal(normalizeTestName(name(", unpipe: undefined")), normalizeTestName(name("")));
});

test("balanced dumps preserve the class and surrounding title", () => {
	for (const dump of ['Socket{ value: [Getter], nested: { text: "} ] \\\"" } }', "Socket { value: [Getter] }", "[Object: null prototype] { value: [Getter] }"]) {
		assert.equal(normalizeTestName(`before ${dump} after`), `before ${dump.startsWith("[") ? "Object" : "Socket"}{…} after`);
	}
	assert.equal(normalizeTestName("before Socket{\nvalue: 1\n} after"), "before Socket{…} after");
});

test("ordinary literals, different titles and unbalanced dumps stay distinct", () => {
	for (const name of ["case {}", "case { a: 1 }", "case Socket{ a: 1 }", "other case", "case Socket{ value: [Getter]", "case Socket{ nested: [} }"]) {
		assert.equal(normalizeTestName(name), name);
	}
	assert.equal(normalizeTestName("runs file:///copy/packages/x.ts"), "runs file:///packages/x.ts");
});

test("dump threshold is exact and multiple dumps preserve all surrounding text", () => {
	assert.equal(normalizeTestName(`Socket{${"x".repeat(80)}}`), `Socket{${"x".repeat(80)}}`);
	assert.equal(normalizeTestName(`Socket{${"x".repeat(81)}}`), "Socket{…}");
	assert.equal(normalizeTestName("first Socket{ x: [Getter] } then Other{ x: [Getter] } end"), "first Socket{…} then Other{…} end");
	assert.equal(normalizeTestName("Object{ x: [Getter] } then Socket{ broken"), "Object{ x: [Getter] } then Socket{ broken");
});
