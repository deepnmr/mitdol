import { describe, expect, it } from "vitest";
import { LayerDiagnostics } from "../../src/layers/diagnostics.ts";
import { cleanForTerminal } from "../../src/layers/terminal-text.ts";

describe("terminal text boundary", () => {
	it("removes controls and invisible formatting while retaining newline and tab", () => {
		expect(cleanForTerminal("a\x1b\x07\x9b\u202e\u200b\ufeff\u{e0001}\nb\tc", 100)).toBe("a\nb\tc");
		expect(cleanForTerminal("abcdef", 3)).toBe("[tr");
	});
	it("bounds and sanitizes diagnostic messages", () => {
		const diagnostics = new LayerDiagnostics(5, () => {});
		diagnostics.note("alpha", "LAYER_HANDLER_FAILED", "tool:test", `\x1b\x9b\u202e${"a".repeat(3000)}`);
		expect(diagnostics.list()[0]?.message).toBe(`${"a".repeat(1989)}[truncated]`);
	});
});
