import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { checkLicense, containsWasm } from "./license-check.mjs";

test("WASM fingerprint detection ignores filenames and skips unrelated modules", () => {
	const fixture = Buffer.from([0, 97, 115, 109, 1, 0, 0, 0]);
	const digest = createHash("sha256").update(fixture).digest("hex");
	const other = Buffer.from([0, 97, 115, 109, 2, 0, 0, 0]);
	assert.equal(containsWasm(other, fixture.length, digest), false);
	assert.equal(containsWasm(Buffer.concat([other, fixture, other]), fixture.length, digest), true);
});

test("license requires exact copyright, pin and source, including tarball notices", () => {
	const root = mkdtempSync(join(tmpdir(), "license-test-"));
	try {
		const commit = "ab".repeat(20);
		writeFileSync(join(root, "UPSTREAM.json"), JSON.stringify({ repo: "https://example.org/pi", commit }));
		writeFileSync(join(root, "LICENSE"), "Copyright (c) 2026 Earendil Inc.\n");
		writeFileSync(join(root, "NOTICE"), `https://example.org/pi ${commit}\n`);
		assert.deepEqual(checkLicense(root), []);
		const tarball = join(root, "archive.tgz");
		execFileSync("tar", ["-czf", tarball, "-C", root, "LICENSE", "NOTICE"]);
		assert.deepEqual(checkLicense(root, tarball), []);
		const example = "examples/extensions/doom-overlay";
		mkdirSync(join(root, example), { recursive: true });
		writeFileSync(join(root, example, "index.ts"), "");
		execFileSync("tar", ["-czf", tarball, "-C", root, "LICENSE", "NOTICE", "examples"]);
		assert.match(checkLicense(root, tarball).join("; "), /GPL.*doom-overlay/);
		for (const file of ["docs/images/doom-extension.png", "node_modules/highlight.js/styles/theme.css", "node_modules/foo/node_modules/highlight.js/scss/theme.scss"]) {
			mkdirSync(join(root, file, ".."), { recursive: true });
			writeFileSync(join(root, file), "fixture");
			execFileSync("tar", ["-czf", tarball, "-C", root, "LICENSE", "NOTICE", file]);
			assert.ok(checkLicense(root, tarball).some((error) => error.includes(file)));
		}
		execFileSync("tar", ["-czf", tarball, "-C", root, "LICENSE"]);
		assert.deepEqual(checkLicense(root, tarball), ["Tarball missing NOTICE"]);
		writeFileSync(join(root, "NOTICE"), "wrong\n");
		writeFileSync(join(root, "LICENSE"), "Copyright (c) 2026 Earendil Inc. changed\n");
		assert.equal(checkLicense(root).length, 3);
		// An empty or short record value would be found in any NOTICE: it is refused instead.
		for (const record of [{ repo: "", commit: "" }, { repo: "https://example.org/pi", commit: "a" }]) {
			writeFileSync(join(root, "UPSTREAM.json"), JSON.stringify(record));
			writeFileSync(join(root, "NOTICE"), `https://example.org/pi ${commit}\n`);
			assert.ok(checkLicense(root).some((error) => error.startsWith("UPSTREAM.json")));
		}
		rmSync(join(root, "NOTICE"));
		assert.throws(() => checkLicense(root), /ENOENT/);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});
