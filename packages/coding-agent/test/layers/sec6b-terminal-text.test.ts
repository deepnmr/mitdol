// Terminal character limits include the truncation marker.
import { describe, expect, it } from "vitest";
import { cleanForTerminal } from "../../src/layers/terminal-text.ts";

describe("small terminal limits", () => {
	it.each([0, 1, 2, 3, 10, 11, 12])("never exceeds a limit of %i UTF-16 code units", (limit) => {
		expect(cleanForTerminal("a".repeat(40), limit).length).toBeLessThanOrEqual(limit);
	});
});
