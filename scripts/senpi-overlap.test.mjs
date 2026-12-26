import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findOverlaps, scan, significant } from "./senpi-overlap.mjs";

test("scan checks generated-looking paths and added lines of modifications and renames", () => {
	const root = mkdtempSync(join(tmpdir(), "overlap-tree-"));
	const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")));
	const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", env });
	const copied = [1, 2, 3].map((n) => `const referenceValue${n} = "a reference-only implementation expression";`).join("\n");
	try {
		git("init", "-q");
		writeFileSync(join(root, "old.ts"), "original\n".repeat(10));
		writeFileSync(join(root, "modified.ts"), "original\n");
		git("add", ".");
		git("-c", "user.name=Test", "-c", "user.email=test@localhost", "-c", "core.hooksPath=/dev/null", "commit", "-qm", "base");
		writeFileSync(join(root, "UPSTREAM.json"), JSON.stringify({ commit: git("rev-parse", "HEAD").trim() }));
		git("update-ref", "refs/remotes/upstream/main", "HEAD");
		const reference = join(root, "reference"); mkdirSync(reference);
		writeFileSync(join(reference, "reference.ts"), copied);
		const cache = join(root, "cache");
		for (const path of ["src/data/x.ts", "src/dist/x.ts", "x.generated.ts", "bun.lock.ts", "x.cjs", "x.mts", "x.cts", "x.jsx", "bin/tool", "x.TS", "x.sh", "packages/coding-agent/src/brand.generated.ts"]) {
			mkdirSync(join(root, path, ".."), { recursive: true });
			writeFileSync(join(root, path), copied);
		}
		writeFileSync(join(root, "modified.ts"), `original\n${copied}`);
		writeFileSync(join(root, ":(literal)x.ts"), copied);
		git("--literal-pathspecs", "add", ":(literal)x.ts");
		git("mv", "old.ts", "renamed.ts");
		writeFileSync(join(root, "renamed.ts"), `${"original\n".repeat(10)}${copied}`);
		symlinkSync("missing-target", join(root, "link.ts"));
		symlinkSync(reference, join(root, "directory-link.ts"));
		const result = scan(root, reference, cache);
		for (const path of ["src/data/x.ts", "src/dist/x.ts", "x.generated.ts", "bun.lock.ts", "x.cjs", "x.mts", "x.cts", "x.jsx", "bin/tool", "x.TS", "x.sh", "packages/coding-agent/src/brand.generated.ts", "modified.ts", "renamed.ts"]) assert.ok(result.runs.some((run) => run.path === path), path);
		mkdirSync(cache, { recursive: true });
		writeFileSync(join(cache, `pi-lines-v2-${git("rev-parse", "HEAD").trim()}.json`), JSON.stringify(copied.split("\n")));
		assert.ok(scan(root, reference, cache).runs.some(run => run.path === "modified.ts"));
		assert.equal(result.referenceLines, 3);
		assert.equal(result.runs.find((run) => run.path === "modified.ts").startLine, 2);
		assert.equal(result.runs.some((run) => run.path === "link.ts"), false);
		assert.ok(result.runs.some((run) => run.path === ":(literal)x.ts"));
		git("update-index", "--add", "--cacheinfo", "160000", git("rev-parse", "HEAD").trim(), "nested-repo");
		assert.throws(() => scan(root, reference), /gitlinks/);
		git("update-index", "--force-remove", "nested-repo");
		git("-c", "user.name=Test", "-c", "user.email=test@localhost", "-c", "core.hooksPath=/dev/null", "commit", "-qm", "fork addition");
		const pin = JSON.parse(readFileSync(join(root, "UPSTREAM.json"), "utf8")).commit;
		writeFileSync(join(root, "UPSTREAM.json"), JSON.stringify({ commit: git("rev-parse", "HEAD").trim() }));
		assert.throws(() => scan(root, reference), /upstream\/main history/);
		writeFileSync(join(root, "UPSTREAM.json"), JSON.stringify({ commit: pin }));
		rmSync(join(reference, "reference.ts"));
		assert.throws(() => scan(root, reference, cache), /reference.*empty/i);
		assert.throws(() => scan(root, join(root, "missing"), cache), /reference/i);
	} finally { rmSync(root, { recursive: true, force: true }); }
});

test("overlap rejects commit options and cache traversal before executing git", () => {
	const root = mkdtempSync(join(tmpdir(), "overlap-pin-"));
	try {
		for (const commit of ["--output=owned", "../escape", "HEAD"]) {
			writeFileSync(join(root, "UPSTREAM.json"), JSON.stringify({ commit }));
			assert.throws(() => scan(root, root, join(root, "cache")), /Invalid upstream commit/);
		}
	} finally { rmSync(root, { recursive: true, force: true }); }
});

test("overlap compares trimmed significant lines and exempts pi lines", () => {
	const unique = 'const referenceOnly = "a sufficiently long unique expression";';
	const inherited = 'const inheritedValue = "an equally long inherited expression";';
	const imports = 'import { someLongImportedFunctionName } from "some-long-module-name";';
	assert.equal(significant(imports), false);
	assert.equal(significant('export { someLongImportedFunctionName } from "some-long-module-name";'), false);
	assert.equal(significant(`// https://example.org/${"x".repeat(50)}`), false);
	assert.equal(significant("[]{}();".repeat(10)), false);
	assert.equal(significant("short"), false);
	assert.equal(significant('export const localExpression = "this is a long enough implementation";'), true);
	assert.deepEqual(findOverlaps([{ path: "new.ts", text: ` ${unique} \n${inherited}\n${imports}` }], new Set([unique, inherited, imports]), new Set([inherited])), { runs: [], singles: [{ path: "new.ts", line: 1, text: unique }], pass: true });
	assert.deepEqual(findOverlaps([{ path: "new.ts", text: unique }], new Set(), new Set()), { runs: [], singles: [], pass: true });
});

test("three consecutive qualifying copied lines fail despite intervening short lines", () => {
	const copied = [1, 2, 3].map((number) => `const copiedValue${number} = "a long reference-only implementation line";`);
	const result = findOverlaps([{ path: "block.ts", text: copied.join("\n}\n") }], new Set(copied), new Set());
	assert.equal(result.pass, false);
	assert.deepEqual(result.runs, [{ path: "block.ts", startLine: 1, endLine: 5 }]);
	assert.deepEqual(result.singles, []);
});

test("scattered singles and doubles pass and retain review lines", () => {
	const match = 'const matchingValue = "a sufficiently long reference-only expression";';
	const separator = 'const independentValue = "a sufficiently long original expression";';
	const result = findOverlaps([{ path: "scattered.ts", text: [match, separator, match, match, separator, match].join("\n") }], new Set([match]), new Set());
	assert.equal(result.pass, true);
	assert.deepEqual(result.runs, []);
	assert.deepEqual(result.singles.map(({ line }) => line), [1, 3, 4, 6]);
	assert.ok(result.singles.every(({ text }) => text === match));
});

test("scan fails closed for NUL, invalid UTF-8 and content attributes and lists real binaries", () => {
	const root = mkdtempSync(join(tmpdir(), "overlap-encoding-"));
	const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")));
	const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", env });
	const copied = [1, 2, 3].map((n) => `const referenceValue${n} = "a reference-only implementation expression";`).join("\n");
	try {
		git("init", "-q");
		writeFileSync(join(root, ".git/info/exclude"), "reference/\n");
		writeFileSync(join(root, "base.ts"), "original\n");
		git("add", ".");
		git("-c", "user.name=Test", "-c", "user.email=test@localhost", "-c", "core.hooksPath=/dev/null", "commit", "-qm", "base");
		writeFileSync(join(root, "UPSTREAM.json"), JSON.stringify({ commit: git("rev-parse", "HEAD").trim() }));
		git("update-ref", "refs/remotes/upstream/main", "HEAD");
		const reference = join(root, "reference"); mkdirSync(reference);
		writeFileSync(join(reference, "reference.ts"), copied);
		for (const bytes of [Buffer.from(`${copied}\n// \0\n`), Buffer.from(copied, "utf16le"), Buffer.from([0xff, 0xfe, 0xfd])]) {
			writeFileSync(join(root, "candidate.ts"), bytes);
			assert.throws(() => scan(root, reference), /candidate\.ts.*(?:NUL|UTF-8)/);
		}
		writeFileSync(join(root, "candidate.ts"), "safe\n");
		for (const attribute of ["working-tree-encoding=UTF-16", "filter=custom", "ident"]) {
			writeFileSync(join(root, ".gitattributes"), `candidate.ts ${attribute}\n`);
			assert.throws(() => scan(root, reference), /candidate\.ts.*attribute/);
		}
		rmSync(join(root, ".gitattributes"));
		writeFileSync(join(root, "image.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0xff]));
		const result = scan(root, reference);
		assert.equal(result.pass, true);
		assert.deepEqual(result.binaries, ["image.png"]);
		writeFileSync(join(reference, "reference.ts"), `${copied}\n// \0\n`);
		writeFileSync(join(root, "candidate.ts"), copied);
		const referenceNul = scan(root, reference);
		assert.equal(referenceNul.pass, false);
		assert.equal(referenceNul.referenceNulFiles, 1);
		assert.ok(referenceNul.runs.some((run) => run.path === "candidate.ts"));
		for (const ending of ["\r", "\u2028", "\u2029"]) assert.equal(findOverlaps([{ path: "candidate.ts", text: copied.replaceAll("\n", ending) }], new Set(copied.split("\n")), new Set()).pass, false);
		writeFileSync(join(root, "candidate.ts"), copied);
		git("add", "candidate.ts");
		writeFileSync(join(root, "candidate.ts"), "safe\n");
		assert.ok(scan(root, reference).runs.some((run) => run.path === "candidate.ts (index)"));
		rmSync(join(root, "candidate.ts"));
		assert.throws(() => scan(root, reference), /missing or unreadable: candidate\.ts/);
		writeFileSync(join(root, "candidate.ts"), "safe\n");
		mkdirSync(join(root, "node_modules/hidden"), { recursive: true });
		writeFileSync(join(root, "node_modules/hidden/code.ts"), copied);
		git("add", "-f", "node_modules/hidden/code.ts");
		assert.throws(() => scan(root, reference), /Forbidden source directory: node_modules/);
	} finally { rmSync(root, { recursive: true, force: true }); }
});
