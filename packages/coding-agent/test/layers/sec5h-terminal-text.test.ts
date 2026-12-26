// Terminal text cannot synthesize invisible code points or consume unbounded cleaning work.
import { describe, expect, it } from "vitest";
import { cleanForTerminal } from "../../src/layers/terminal-text.ts";

describe("terminal text limits", () => {
	it("removes lone surrogates before removing intervening formatting", () => {
		expect(cleanForTerminal("a\udb40\u200b\udc41b", 100)).toBe("ab");
		expect(cleanForTerminal("a\u{1f600}b", 2)).toBe("[t");
	});
	it("removes default ignorable characters outside the formatting category", () => {
		expect(cleanForTerminal("a\ufe0f\u{e0100}\u115f\u3164\u034f\u{e0080}b", 100)).toBe("ab");
	});
	it("bounds the input scanned even when the prefix contains only removed characters", () => {
		expect(cleanForTerminal(`${"\u200b".repeat(100000)}tail`, 10)).toBe("[truncated");
		expect(cleanForTerminal("text", 0)).toBe("");
		expect(cleanForTerminal("abcdef", 3)).toBe("[tr");
		expect(cleanForTerminal("abc", 3)).toBe("abc");
	});
});
