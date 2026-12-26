import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

test("brand rehearsal refuses checkout links escaping its disposable copy", () => {
	for (const absolute of [false, true]) {
		const parent = mkdtempSync(join(tmpdir(), "brand-rehearse-test-"));
		try {
			const root = join(parent, "repo");
			mkdirSync(join(root, "scripts"), { recursive: true });
			copyFileSync(new URL("./brand-rehearse.mjs", import.meta.url), join(root, "scripts/brand-rehearse.mjs"));
			writeFileSync(join(parent, "sentinel"), "unchanged");
			writeFileSync(join(root, "brand.json"), JSON.stringify({ configDir: ".engine" }));
			writeFileSync(join(root, "scripts/brand.mjs"), 'import { writeFileSync } from "node:fs"; writeFileSync("escape", "overwritten"); process.exit(1);');
			symlinkSync(absolute ? join(parent, "sentinel") : "../sentinel", join(root, "escape"));
			const result = spawnSync(process.execPath, [join(root, "scripts/brand-rehearse.mjs")], { encoding: "utf8" });
			assert.notEqual(result.status, 0);
			assert.match(result.stderr, /symlink escapes rehearsal/);
			assert.equal(readFileSync(join(parent, "sentinel"), "utf8"), "unchanged");
		} finally { rmSync(parent, { recursive: true, force: true }); }
	}
});
