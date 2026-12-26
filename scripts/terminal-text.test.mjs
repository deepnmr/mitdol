import assert from "node:assert/strict";
import { test } from "node:test";
import { NOISE, NOISE_SHOWN } from "./confine-test-support.mjs";
import { visibleOutput, visibleText } from "./terminal-text.mjs";

test("every control and invisible character but newline and tab becomes visible", () => {
	for (let point = 0; point < 0xa0; point++) {
		const char = String.fromCodePoint(point);
		if (/[\p{Cc}]/u.test(char) && char !== "\n" && char !== "\t") assert.equal(visibleText(char), `\\u{${point.toString(16)}}`);
	}
	assert.equal(visibleText("\u202e\u200b\u2028\u2029\u{e0001}\ud800"), String.raw`\u{202e}\u{200b}\u{2028}\u{2029}\u{e0001}\u{d800}`);
	assert.equal(visibleText("plain\ttext\ncaf\u00e9 \u{1f600} a\\b"), "plain\ttext\ncaf\u00e9 \u{1f600} a\\\\b");
});

test("the result does not depend on where the output is cut", () => {
	for (let cut = 0; cut <= NOISE.length; cut++) {
		const output = visibleOutput();
		assert.equal(output.write(NOISE.subarray(0, cut)) + output.write(NOISE.subarray(cut)) + output.end(), NOISE_SHOWN);
	}
	const bytes = visibleOutput();
	assert.equal([...NOISE].map((byte) => bytes.write(Buffer.from([byte]))).join("") + bytes.end(), NOISE_SHOWN);
});

test("raw C1 bytes and a cut last character end as replacement characters; empty output stays empty", () => {
	const output = visibleOutput();
	assert.equal(output.write(Buffer.from([0x9b, 0x36, 0x6e, 0xc3])) + output.end(), "\ufffd6n\ufffd\n");
	assert.equal(visibleOutput().end(), "");
});
