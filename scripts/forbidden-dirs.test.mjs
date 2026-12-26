import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { scanDirectories } from "./forbidden-dirs.mjs";

test("forbidden directory scan detects case variants, resolved links and tracked dependency paths", () => {
	const root = mkdtempSync(join(tmpdir(), "forbidden-test-"));
	try {
		const tree = join(root, "tree");
		mkdirSync(tree);
		mkdirSync(join(root, "Bunshin-TS"));
		symlinkSync(join(root, "Bunshin-TS"), join(tree, "alias"));
		mkdirSync(join(tree, "OMO-RELAY-DAEMON"));
		mkdirSync(join(tree, "node_modules"));
		symlinkSync(tree, join(tree, "loop"));
		const result = scanDirectories(tree, ["node_modules/BUNSHIN-TS-RELAY/code.js"]);
		assert.equal(result.length, 3);
		assert.ok(result.includes(join(tree, "alias")));
		assert.ok(result.includes(join(tree, "OMO-RELAY-DAEMON")));
		assert.ok(result.includes(join(tree, "node_modules/BUNSHIN-TS-RELAY/code.js")));
	} finally { rmSync(root, { recursive: true, force: true }); }
});

test("scan checks dependency links, file links and nested dependencies but excludes git metadata", () => {
	const root = mkdtempSync(join(tmpdir(), "forbidden-links-"));
	try {
		const tree = join(root, "tree");
		mkdirSync(join(tree, "node_modules/a/node_modules/bunshin-ts"), { recursive: true });
		mkdirSync(join(root, "omo-relay-daemon"));
		writeFileSync(join(root, "omo-relay-daemon/file"), "");
		symlinkSync(join(root, "omo-relay-daemon"), join(tree, "node_modules/alias"));
		symlinkSync(join(root, "omo-relay-daemon/file"), join(tree, "file-link"));
		mkdirSync(join(tree, "nested/.git/bunshin-ts-relay"), { recursive: true });
		const found = scanDirectories(tree);
		for (const path of ["node_modules/a/node_modules/bunshin-ts", "node_modules/alias", "file-link"]) assert.ok(found.includes(join(tree, path)), path);
		assert.ok(!found.includes(join(tree, "nested/.git/bunshin-ts-relay")));
	} finally { rmSync(root, { recursive: true, force: true }); }
});

test("scan identifies aliased package metadata and ignores ordinary files with forbidden names", () => {
	const root = mkdtempSync(join(tmpdir(), "forbidden-alias-"));
	try {
		mkdirSync(join(root, "node_modules/alias"), { recursive: true });
		writeFileSync(join(root, "node_modules/alias/package.json"), JSON.stringify({ name: "omo-relay-daemon" }));
		writeFileSync(join(root, "bunshin-ts"), "ordinary file");
		assert.deepEqual(scanDirectories(root), [join(root, "node_modules/alias")]);
	} finally { rmSync(root, { recursive: true, force: true }); }
});

test("scan tolerates broken links and never descends through links outside its root", () => {
	const root = mkdtempSync(join(tmpdir(), "forbidden-boundary-"));
	try {
		const tree = join(root, "tree");
		mkdirSync(tree);
		mkdirSync(join(root, "outside/bunshin-ts"), { recursive: true });
		symlinkSync(join(root, "missing"), join(tree, "broken"));
		symlinkSync(join(root, "outside"), join(tree, "external"));
		assert.deepEqual(scanDirectories(tree), []);
	} finally { rmSync(root, { recursive: true, force: true }); }
});

test("CLI through a linked script runs the scan and refuses empty reference trees", () => {
	const root = mkdtempSync(join(tmpdir(), "forbidden-cli-"));
	try {
		mkdirSync(join(root, "scripts"));
		copyFileSync(new URL("./forbidden-dirs.mjs", import.meta.url), join(root, "scripts/forbidden-dirs.mjs"));
		symlinkSync(join(root, "scripts/forbidden-dirs.mjs"), join(root, "scan.mjs"));
		assert.equal(spawnSync("git", ["init", "-q"], { cwd: root }).status, 0);
		mkdirSync(join(root, "empty"));
		const result = spawnSync(process.execPath, [join(root, "scan.mjs")], { env: { ...process.env, ENGINE_REF_DIR: join(root, "empty") }, encoding: "utf8" });
		assert.equal(result.status, 1);
		assert.match(result.stderr, /no reference trees/);
	} finally { rmSync(root, { recursive: true, force: true }); }
});
