import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("./layer-api.mjs", import.meta.url));
const repo = fileURLToPath(new URL("../", import.meta.url));
const FILES = ["api-types.ts", "events.ts", "errors.ts", "manifest.ts", "version.ts"];

/** A throwaway checkout holding only the surface files. */
function copyOfSurface() {
	const root = mkdtempSync(join(tmpdir(), "layer-api-"));
	const layers = join(root, "packages/coding-agent/src/layers");
	mkdirSync(layers, { recursive: true });
	mkdirSync(join(root, "docs"));
	for (const file of FILES) cpSync(join(repo, "packages/coding-agent/src/layers", file), join(layers, file));
	return { root, layers };
}

function run(root, mode) {
	return spawnSync(process.execPath, [script, mode, "--root", root], { encoding: "utf8" });
}

test("a surface change without a version bump is refused; with a bump it is recorded", () => {
	const { root, layers } = copyOfSurface();
	try {
		assert.equal(run(root, "--check").status, 1, "no record yet");
		assert.equal(run(root, "--write").status, 0);
		assert.equal(run(root, "--check").status, 0);

		const types = join(layers, "api-types.ts");
		writeFileSync(types, readFileSync(types, "utf8").replace("export interface LayerCapability {", "export interface LayerCapability {\n\tadded: string;"));
		const check = run(root, "--check");
		assert.equal(check.status, 1);
		assert.match(check.stderr, /surface differs/);
		const refused = run(root, "--write");
		assert.equal(refused.status, 1);
		assert.match(refused.stderr, /bump it first/);

		const version = join(layers, "version.ts");
		writeFileSync(version, readFileSync(version, "utf8").replace(/ENGINE_API_VERSION = "[^"]+"/, 'ENGINE_API_VERSION = "99.0.0"'));
		assert.equal(run(root, "--write").status, 0);
		assert.equal(run(root, "--check").status, 0);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test("comments and layout do not count as surface, a stale document does", () => {
	const { root, layers } = copyOfSurface();
	try {
		assert.equal(run(root, "--write").status, 0);
		const errors = join(layers, "errors.ts");
		writeFileSync(errors, `// an extra comment\n\n${readFileSync(errors, "utf8")}`);
		assert.equal(run(root, "--check").status, 0, "a comment-only change keeps the surface");
		writeFileSync(join(root, "docs/LAYER-API.md"), "stale");
		const stale = run(root, "--check");
		assert.equal(stale.status, 1);
		assert.match(stale.stderr, /stale/);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test("every exported name of the surface has a doc comment in this repository", () => {
	const { root } = copyOfSurface();
	try {
		const written = run(root, "--write");
		assert.equal(written.status, 0, written.stderr);
		assert.doesNotMatch(written.stderr, /no doc comment/);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test("writing refuses linked outputs and linked output parents before either write", () => {
	for (const target of ["docs/LAYER-API.md", "packages/coding-agent/src/layers/api.snapshot.json", "docs"]) {
		const { root } = copyOfSurface();
		try {
			assert.equal(run(root, "--write").status, 0);
			const external = mkdtempSync(join(tmpdir(), "layer-output-"));
			try {
				const sentinel = join(external, "sentinel");
				writeFileSync(sentinel, "unchanged");
				rmSync(join(root, target), { recursive: true });
				symlinkSync(target === "docs" ? external : sentinel, join(root, target));
				const result = run(root, "--write");
				assert.notEqual(result.status, 0, target);
				assert.equal(readFileSync(sentinel, "utf8"), "unchanged");
			} finally { rmSync(external, { recursive: true, force: true }); }
		} finally { rmSync(root, { recursive: true, force: true }); }
	}
});
