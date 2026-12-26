import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

test("brand generation validates every key and quotes generated keys", () => {
	const root = mkdtempSync(join(tmpdir(), "brand-test-"));
	try {
		mkdirSync(join(root, "scripts"));
		mkdirSync(join(root, "packages/coding-agent/src"), { recursive: true });
		copyFileSync(new URL("./brand.mjs", import.meta.url), join(root, "scripts/brand.mjs"));
		writeFileSync(join(root, "scripts/generate-coding-agent-install-lock.mjs"), "");
		writeFileSync(join(root, "packages/coding-agent/package.json"), JSON.stringify({ version: "1", bin: { engine: "cli.js" } }));
		const brand = { command: "engine", configDir: ".engine", envPrefix: "ENGINE", services: { url: "quote\"\nvalue" } };
		const run = (value) => {
			writeFileSync(join(root, "brand.json"), JSON.stringify(value));
			return spawnSync(process.execPath, [join(root, "scripts/brand.mjs"), "--apply"], { encoding: "utf8" });
		};
		for (const value of [{ ...brand, ["x; injected()"]: "bad" }, { ...brand, services: { ["x; injected()"]: "bad" } }]) assert.notEqual(run(value).status, 0);
		for (const [key, values] of Object.entries({ command: ["../../x", "", 42], configDir: ["../x", "a/b", "..", ""], envPrefix: ["lower", "", null, undefined] })) {
			for (const value of values) assert.notEqual(run({ ...brand, [key]: value }).status, 0, `${key}: ${value}`);
		}
		for (const key of ["__proto__", "constructor", "prototype"]) {
			assert.notEqual(run({ ...brand, [key]: {} }).status, 0, key);
			assert.notEqual(run({ ...brand, services: { [key]: {} } }).status, 0, key);
		}
		assert.equal(run(brand).status, 0);
		const generated = readFileSync(join(root, "packages/coding-agent/src/brand.generated.ts"), "utf8");
		assert.ok(generated.includes('"command": "engine"'));
		assert.ok(generated.includes('readonly "url":'));
		assert.ok(generated.includes(JSON.stringify(brand.services.url)));
	} finally { rmSync(root, { recursive: true, force: true }); }
});
