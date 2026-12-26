// A broken engine settings file: where it is broken, and what the user is told when tools are refused.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ENGINE_SETTINGS_FILE, loadEngineSettings } from "../../src/layers/engine-settings.ts";

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function problemOf(content: string): string | undefined {
	const dir = mkdtempSync(join(tmpdir(), "settings-reason-"));
	dirs.push(dir);
	writeFileSync(join(dir, ENGINE_SETTINGS_FILE), content);
	return loadEngineSettings(dir).problem;
}

describe("a broken engine settings file", () => {
	it("says the line and column of a syntax error", () => {
		expect(problemOf('{\n\t"layers": {},\n\t"permissions": { "default": "ask" ]\n}')).toMatch(
			/not valid JSON at line 3, column \d+/,
		);
		// A text that ends too early: the place is its end.
		expect(problemOf('{\n\t"layers": {')).toMatch(/not valid JSON at line 2, column \d+/);
	});

	it("says when the file is JSON but not an object", () => {
		expect(problemOf("[1, 2]")).toBe("the file is not a JSON object");
	});

	it("has no problem for a valid file", () => {
		expect(problemOf('{ "layers": {} }')).toBeUndefined();
	});
});
