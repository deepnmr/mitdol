import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { firstModule, writesInternalEnvironment } from "./check-entry-graphs.mjs";

test("first module uses syntax rather than comments or whitespace", () => {
	for (const source of ['export * from "./x.ts";\nimport "./brand-env.ts";', 'import"./x.ts";\nimport "./brand-env.ts";', '/* import "./brand-env.ts"; */\nimport "./x.ts";', 'const text = `\nimport "./brand-env.ts";\n`;\nimport "./x.ts";']) assert.equal(firstModule(source), "./x.ts");
	assert.equal(firstModule('import type { X } from "./x.ts";\nimport "./brand-env.ts";'), "./brand-env.ts");
});

test("checker runs when invoked through a symbolic link", () => {
	const dir = mkdtempSync(join(tmpdir(), "entry-check-link-"));
	try {
		const link = join(dir, "check.mjs");
		symlinkSync(new URL("./check-entry-graphs.mjs", import.meta.url), link);
		const result = spawnSync(process.execPath, [link], { encoding: "utf8" });
		assert.match(result.stdout + result.stderr, /Entry point graphs|violation\(s\)/);
	} finally { rmSync(dir, { recursive: true, force: true }); }
});

test("internal environment policy follows wrappers and process imports", () => {
	for (const source of [
		'(process.env as Record<string, string>).PI_X = "x";', 'process.env!.PI_X = "x";',
		'(process.env).PI_X = "x";', 'globalThis.process.env.PI_X = "x";', 'global.process.env.PI_X = "x";',
		'const e = process.env as Record<string, string>; e.PI_X = "x";',
		'import { env } from "node:process"; env.PI_X = "x";', 'import proc from "node:process"; proc.env.PI_X = "x";',
		'import * as proc from "process"; proc.env.PI_X = "x";', 'let env; ({ env } = process); env.PI_X = "x";',
		'((e) => { e.PI_X = "x"; })(process.env);',
	]) assert.equal(writesInternalEnvironment(source), true, source);
});

test("internal environment policy covers replacement and nested write targets", () => {
	for (const source of [
		'process.env = { ...process.env, PI_X: "x" };', '[process.env.PI_X] = ["x"];',
		'({ a: process.env.PI_X } = obj);', 'for (process.env.PI_X of list) {}', 'for (process.env.PI_X in obj) {}',
		'const set = Reflect.set; set(process.env, "PI_X", "x");',
	]) assert.equal(writesInternalEnvironment(source), true, source);
});

test("internal environment writes include aliases and every assignment operator", () => {
	assert.equal(writesInternalEnvironment('let env; env = process.env; env.PI_X = "x";'), true);
	for (const source of ['process.env.PI_X2 = "x";', 'process.env["PI_X"] ??= "x";', 'process.env.PI_X += "x";', 'delete process.env.PI_X;', 'Object.assign(process.env, { PI_X: "x" });', 'const env = process.env; env.PI_X = "x";', 'const p = process; const e = p.env; e["PI_X"] = "x";', 'const { env } = process; env.PI_X = "x";', 'process.env[name] = "x";', 'process.env.PI_X++;']) assert.equal(writesInternalEnvironment(source), true, source);
	assert.equal(writesInternalEnvironment('const env = process.env; console.log(env.PI_X);'), false);
	assert.equal(writesInternalEnvironment('process.env.PUBLIC_NAME = "x";'), false);
	assert.equal(writesInternalEnvironment('if (!process.env.PI_OFFLINE) console.log("online");'), false);
});
