import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

test("runner refuses aliases of the real home", () => {
	const root = mkdtempSync(join(tmpdir(), "checklist-run-test-"));
	try {
		copyFileSync(new URL("./run.mjs", import.meta.url), join(root, "run.mjs"));
		writeFileSync(join(root, "items.mjs"), "export const ITEMS={A1:{title:'test',run:async()=>({pass:true,lines:[]})}};");
		mkdirSync(join(root, "evidence"));
		writeFileSync(join(root, "lib.mjs"), `export const cleanup=()=>{}; export const evidenceDir=()=>${JSON.stringify(join(root, "evidence"))};`);
		symlinkSync(userInfo().homedir, join(root, "home-link"));
		for (const home of [userInfo().homedir + "/", userInfo().homedir + "/.", join(root, "home-link"), "", "."]) {
			const result = spawnSync(process.execPath, [join(root, "run.mjs"), "A1"], { env: { ...process.env, HOME: home }, encoding: "utf8" });
			assert.equal(result.status, 2, home);
			assert.match(result.stderr, /Refusing to run/);
		}
	} finally { rmSync(root, { recursive: true, force: true }); }
});
