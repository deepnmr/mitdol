import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { MAX_UPSTREAM_FILES, packageChanges, surface } from "./upstream-surface.mjs";

test("upstream file budget matches the approved name-text surface", () => {
	assert.equal(MAX_UPSTREAM_FILES, 57);
});

test("branding exemption cannot hide scripts, nested names or dependency changes", () => {
	const before = { name: "old", bin: { old: "cli.js" }, scripts: { postinstall: "safe" }, dependencies: { name: "1" } };
	assert.deepEqual(packageChanges(before, { ...before, name: "new", bin: { renamed: "cli.js" } }), { added: 0, deleted: 0 });
	assert.ok(packageChanges(before, { ...before, bin: { renamed: "evil.js" } }).added > 0);
	assert.ok(packageChanges(before, { ...before, bin: { renamed: "cli.js", extra: "cli.js" } }).added > 0);
	const changed = packageChanges(before, { ...before, bin: { scripts: "cli.js" }, scripts: { postinstall: "unsafe" }, dependencies: { name: "2" } });
	assert.deepEqual(changed, { added: 2, deleted: 2 });
});

test("surface includes working changes and deletions, excludes additions and generated names", () => {
	const root = mkdtempSync(join(tmpdir(), "surface-test-"));
	// Inherited GIT_* routing (from a hook, for example) must not send these calls to the real repository.
	const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")));
	const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", env });
	try {
		git("init", "-q");
		mkdirSync(join(root, "packages", "coding-agent"), { recursive: true });
		writeFileSync(join(root, "original.ts"), "old\n");
		writeFileSync(join(root, "deleted.ts"), "gone\n");
		writeFileSync(join(root, "package-lock.json"), "{}\n");
		writeFileSync(join(root, "packages/coding-agent/package.json"), '{\n"name": "old",\n"version": "1"\n}\n');
		git("add", ".");
		git("-c", "user.name=Test", "-c", "user.email=test@localhost", "-c", "core.hooksPath=/dev/null", "commit", "-qm", "base");
		const pin = git("rev-parse", "HEAD").trim();
		assert.throws(() => surface(root, pin), /upstream.*required|upstream.*missing/i);
		git("update-ref", "refs/remotes/upstream/main", pin);
		writeFileSync(join(root, "original.ts"), "new\n");
		rmSync(join(root, "deleted.ts"));
		writeFileSync(join(root, "package-lock.json"), "changed\n");
		writeFileSync(join(root, "new.ts"), "new file\n");
		writeFileSync(join(root, "packages/coding-agent/package.json"), '{\n"name": "new",\n"version": "2"\n}\n');
		writeFileSync(join(root, ".gitattributes"), "after.json -diff\n");
		const result = surface(root, pin);
		assert.equal(result.fileCount, 3);
		assert.equal(result.lines, 5);
		assert.equal(result.withinBudget, true);
		writeFileSync(join(root, "original.ts"), "line\n".repeat(1501));
		assert.equal(surface(root, pin).withinBudget, false);
		assert.equal(surface(root, pin, "HEAD").lines, 0);
		const tree = git("rev-parse", "HEAD^{tree}").trim();
		const unrelated = execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@localhost", "commit-tree", tree], { cwd: root, encoding: "utf8", env, input: "unrelated\n" }).trim();
		assert.throws(() => surface(root, unrelated), /ancestor/);
		git("update-ref", "refs/remotes/upstream/main", unrelated);
		assert.throws(() => surface(root, pin), /upstream/);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});
