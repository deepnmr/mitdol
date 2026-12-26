import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { readText } from "./check-text.mjs";

test("checker text input refuses NUL, invalid UTF-8 and unreadable paths naming the file", () => {
	const root = mkdtempSync(join(tmpdir(), "checker-text-"));
	const path = join(root, "source.ts");
	try {
		for (const bytes of [Buffer.from("// \0"), Buffer.from([0xff])]) {
			writeFileSync(path, bytes);
			assert.throws(() => readText(path), /source\.ts:.*(?:NUL|UTF-8)/);
		}
		writeFileSync(path, "valid");
		assert.equal(readText(path), "valid");
		assert.throws(() => readText(join(root, "missing.ts")), /missing\.ts/);
	} finally { rmSync(root, { recursive: true, force: true }); }
});
