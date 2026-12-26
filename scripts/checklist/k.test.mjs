import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

/** Runs K6 in a throwaway checkout whose docs folder is prepared by `setup`. */
function k6(setup) {
	const parent = mkdtempSync(join(tmpdir(), "checklist-k-test-"));
	const root = join(parent, "checkout");
	try {
		mkdirSync(join(root, "items"), { recursive: true });
		mkdirSync(join(root, "examples/layers"), { recursive: true });
		writeFileSync(join(root, "examples/layers/README.md"), "");
		copyFileSync(new URL("./items/k.mjs", import.meta.url), join(root, "items/k.mjs"));
		writeFileSync(join(root, "lib.mjs"), `export { verdict } from ${JSON.stringify(new URL("./lib.mjs", import.meta.url).href)};
export const ROOT = ${JSON.stringify(root)}; export const UPSTREAM = {}; export const run = async () => ({ code: 0, stdout: "", stderr: "" });`);
		setup({ parent, root });
		const result = spawnSync(process.execPath, ["--input-type=module", "-e", `import { K } from ${JSON.stringify(pathToFileURL(join(root, "items/k.mjs")).href)}; console.log(JSON.stringify(await K.K6.run()));`], { encoding: "utf8" });
		assert.equal(result.status, 0, result.stderr);
		return JSON.parse(result.stdout);
	} finally { rmSync(parent, { recursive: true, force: true }); }
}

const NAME = "bad\u001b[2J\nPASS forged.md";

function assertEscaped(result, reason) {
	assert.equal(result.pass, false);
	const line = result.lines.find((entry) => entry.endsWith(reason));
	assert.ok(line?.includes("bad\\u001b[2J\\u000aPASS forged.md"), JSON.stringify(result.lines));
	assert.ok(result.lines.every((entry) => !/\p{Cc}/u.test(entry)));
}

test("o070-1 K6 escapes the name of a document that is not a regular file", () => {
	assertEscaped(k6(({ root }) => {
		mkdirSync(join(root, "docs"));
		symlinkSync("missing", join(root, "docs", NAME));
	}), "document is not a regular file");
});

test("o070-1 K6 escapes the name of a document outside the repository", () => {
	assertEscaped(k6(({ parent, root }) => {
		mkdirSync(join(parent, "outside"));
		writeFileSync(join(parent, "outside", NAME), "");
		symlinkSync(join(parent, "outside"), join(root, "docs"));
	}), "document escapes repository");
});
