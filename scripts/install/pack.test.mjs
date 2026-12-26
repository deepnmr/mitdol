import assert from "node:assert/strict";
import fs from "node:fs";
import { existsSync, mkdirSync, mkdtempSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { bundledDependencies, copyDependency, copyReleaseSource, packageDestination, dependencySource, validateBrand } from "./pack.mjs";

test("registry source requires matching integrity in both locks", () => {
	const entry = { version: "1", integrity: "sha512-install" };
	for (const integrity of [undefined, "sha512-other"]) assert.throws(() => dependencySource("/repo", "node_modules/pkg", "pkg", entry, { version: "1", integrity }), /pkg.*integrity/);
	assert.throws(() => dependencySource("/repo", "node_modules/pkg", "pkg", { version: "1" }, { version: "1" }), /pkg.*integrity/);
});

test("dependency sources require matching resolved URLs and reject package root links", () => {
	const root = mkdtempSync(join(tmpdir(), "pack-source-"));
	try {
		mkdirSync(join(root, "node_modules"));
		mkdirSync(join(root, "elsewhere"));
		symlinkSync(join(root, "elsewhere"), join(root, "node_modules/pkg"));
		const entry = { version: "1", integrity: "sha512-value", resolved: "https://registry.invalid/pkg.tgz" };
		assert.throws(() => dependencySource(root, "node_modules/pkg", "pkg", entry, { ...entry, resolved: "https://other.invalid/pkg.tgz" }), /resolved/);
		assert.throws(() => dependencySource(root, "node_modules/pkg", "pkg", entry, entry), /symlink|outside/);
	} finally { rmSync(root, { recursive: true, force: true }); }
});

test("workspace root lock source paths cannot traverse", () => {
	const entry = { version: "1", integrity: "sha512-value" };
	assert.throws(() => dependencySource("/repo", "packages/a/node_modules/../../../../tmp/node_modules/pkg", "pkg", entry, entry), /Invalid package path/);
});

test("release manifest brand fields follow settings folder rules", () => {
	const brand = { version: "1.2.3", command: "engine", packageName: "engine", configDir: ".engine" };
	assert.doesNotThrow(() => validateBrand(brand));
	for (const configDir of [undefined, 42, "../../tmp/x", "/tmp/x", "..", ".UPPER", "plain"]) assert.throws(() => validateBrand({ ...brand, configDir }), /brand/);
});

test("release names reject dot segments and leading punctuation", () => {
	const brand = { version: "1.2.3", command: "engine", packageName: "@scope/engine", configDir: ".engine" };
	assert.doesNotThrow(() => validateBrand(brand));
	for (const packageName of [".", "..", ".bin", "@x/..", "@-x/pkg", "-pkg", "_pkg"]) assert.throws(() => validateBrand({ ...brand, packageName }), /brand/);
	for (const command of ["-engine", "_engine"]) assert.throws(() => validateBrand({ ...brand, command }), /brand/);
});

test("dependency sources reject missing paths and broken links", () => {
	const root = mkdtempSync(join(tmpdir(), "pack-broken-"));
	try {
		mkdirSync(join(root, "node_modules"));
		const entry = { version: "1", integrity: "sha512-value" };
		assert.throws(() => dependencySource(root, "node_modules/pkg", "pkg", entry, entry), /ENOENT|missing/);
		symlinkSync("missing", join(root, "node_modules/pkg"));
		assert.throws(() => dependencySource(root, "node_modules/pkg", "pkg", entry, entry), /symlink/);
		assert.throws(() => copyDependency(join(root, "node_modules/pkg"), join(root, "out")), /symlink/);
	} finally { rmSync(root, { recursive: true, force: true }); }
});

test("lock package paths must remain within the payload", () => {
	const payload = "/tmp/payload";
	assert.equal(packageDestination(payload, "node_modules/@scope/pkg/node_modules/dep", "node_modules/@scope/pkg"), "/tmp/payload/node_modules/dep");
	for (const path of ["../../../target/node_modules/pkg", "/node_modules/pkg", "node_modules/../pkg", "node_modules/pkg/../../target", "node_modules/pkg\\target", "node_modules/.", "node_modules/@scope/.."]) assert.throws(() => packageDestination(payload, path, "node_modules/agent"), /Invalid package path/);
});

test("only highlight.js root themes are omitted from the release", () => {
	const root = mkdtempSync(join(tmpdir(), "pack-themes-"));
	try {
		for (const name of ["highlight.js", "other", "@scope/highlight.js"]) {
			const source = join(root, "node_modules", name);
			const destination = join(root, "out", name);
			for (const directory of ["styles", "scss", "lib/styles", "lib/languages"]) {
				mkdirSync(join(source, directory), { recursive: true });
				writeFileSync(join(source, directory, "file"), "fixture");
			}
			writeFileSync(join(source, "LICENSE"), "license");
			copyDependency(source, destination, name);
			for (const directory of ["styles", "scss"]) assert.equal(existsSync(join(destination, directory)), name !== "highlight.js");
			for (const file of ["LICENSE", "lib/styles/file", "lib/languages/file"]) assert.ok(existsSync(join(destination, file)));
		}
	} finally { rmSync(root, { recursive: true, force: true }); }
});

test("dependency copies preserve internal links and reject escaped targets", () => {
	const root = mkdtempSync(join(tmpdir(), "pack-tree-"));
	try {
		const source = join(root, "source");
		mkdirSync(source);
		writeFileSync(join(source, "file"), "safe");
		symlinkSync("file", join(source, "link"));
		symlinkSync(source, join(root, "top-link"));
		assert.throws(() => copyDependency(join(root, "top-link"), join(root, "out")), /symlink/);
		copyDependency(source, join(root, "out"));
		assert.equal(readlinkSync(join(root, "out/link")), "file");
		writeFileSync(join(root, "secret"), "private");
		symlinkSync("../secret", join(source, "escape"));
		assert.throws(() => copyDependency(source, join(root, "rejected")), /symlink escapes/);
		assert.equal(existsSync(join(root, "rejected")), false);
	} finally { rmSync(root, { recursive: true, force: true }); }
});

test("dependency link text cannot leave the package or enter excluded node_modules", () => {
	for (const target of ["../source/file", "node_modules/dep/file", "node_modules/../file"]) {
		const root = mkdtempSync(join(tmpdir(), "pack-link-text-"));
		try {
			const source = join(root, "source");
			mkdirSync(join(source, "node_modules/dep"), { recursive: true });
			writeFileSync(join(source, "file"), "safe");
			symlinkSync("../../file", join(source, "node_modules/dep/file"));
			symlinkSync(target, join(source, "link"));
			assert.throws(() => copyDependency(source, join(root, "out")), /symlink escapes/);
			assert.equal(existsSync(join(root, "out")), false);
		} finally { rmSync(root, { recursive: true, force: true }); }
	}
});

test("release metadata copies reject root, broken, and nested symlinks", () => {
	const root = mkdtempSync(join(tmpdir(), "pack-metadata-"));
	try {
		writeFileSync(join(root, "LICENSE"), "license");
		mkdirSync(join(root, "install-lock"));
		writeFileSync(join(root, "install-lock/package-lock.json"), "{}");
		copyReleaseSource(join(root, "LICENSE"), join(root, "license-copy"));
		copyReleaseSource(join(root, "install-lock"), join(root, "lock-copy"));
		for (const target of ["LICENSE", "missing"]) {
			symlinkSync(target, join(root, "NOTICE"));
			assert.throws(() => copyReleaseSource(join(root, "NOTICE"), join(root, "out")), /regular|symlink/);
			rmSync(join(root, "NOTICE"));
		}
		symlinkSync("../LICENSE", join(root, "install-lock/link"));
		assert.throws(() => copyReleaseSource(join(root, "install-lock"), join(root, "out")), /regular|symlink/);
		assert.equal(existsSync(join(root, "out")), false);
	} finally { rmSync(root, { recursive: true, force: true }); }
});

test("dependency copies exclude case variants of node_modules and reject links into them", () => {
	const root = mkdtempSync(join(tmpdir(), "pack-case-"));
	try {
		const source = join(root, "source");
		mkdirSync(join(source, "Node_Modules"), { recursive: true });
		writeFileSync(join(source, "Node_Modules/file"), "excluded");
		copyDependency(source, join(root, "out"));
		assert.equal(existsSync(join(root, "out/Node_Modules")), false);
		symlinkSync("Node_Modules/file", join(source, "link"));
		assert.throws(() => copyDependency(source, join(root, "rejected")), /symlink escapes/);
	} finally { rmSync(root, { recursive: true, force: true }); }
});

test("copies revalidate the materialized tree after a source link swap", () => {
	const root = mkdtempSync(join(tmpdir(), "pack-copy-race-"));
	const original = fs.cpSync;
	try {
		const source = join(root, "source");
		mkdirSync(source);
		writeFileSync(join(source, "file"), "safe");
		writeFileSync(join(root, "secret"), "private");
		fs.cpSync = (from, to, options) => {
			rmSync(join(source, "file"));
			symlinkSync("../secret", join(source, "file"));
			return original(from, to, options);
		};
		syncBuiltinESMExports();
		for (const copy of [copyDependency, copyReleaseSource]) {
			rmSync(join(source, "file"));
			writeFileSync(join(source, "file"), "safe");
			assert.throws(() => copy(source, join(root, copy.name)), /symlink|regular/);
		}
	} finally {
		fs.cpSync = original;
		syncBuiltinESMExports();
		rmSync(root, { recursive: true, force: true });
	}
});

test("the npm bundle lists every direct dependency and rejects missing or replaced packages", () => {
	const root = mkdtempSync(join(tmpdir(), "pack-bundled-"));
	try {
		const dependencies = { "@scope/workspace": "2.0.0", library: "1.0.0" };
		for (const [name, version] of Object.entries(dependencies)) {
			const folder = join(root, "node_modules", name);
			mkdirSync(folder, { recursive: true });
			writeFileSync(join(folder, "package.json"), JSON.stringify({ name, version }));
		}
		assert.deepEqual(bundledDependencies(root, dependencies), ["@scope/workspace", "library"]);
		assert.throws(() => bundledDependencies(root, { ...dependencies, library: "2.0.0" }), /mismatch/);
		assert.throws(() => bundledDependencies(root, { missing: "1.0.0" }), /ENOENT/);
	} finally { rmSync(root, { recursive: true, force: true }); }
});
