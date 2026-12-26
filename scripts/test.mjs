// `npm test`: the whole test suite, in two parts.
//
// 1. Upstream's suite, under upstream's brand. Upstream's tests assert upstream's names, folders, variable prefix
//    and service addresses, many of them through a command line they start themselves. They stay unedited: a
//    full copy of this checkout gets the upstream brand file (scripts/brand.upstream.json) applied with the same
//    one command a rename uses, and the suite runs there. The working tree is never switched.
// 2. This engine's own tests (packages/coding-agent/test/layers), under the shipped brand, in place.
//
// Arguments go to part 1's vitest. Exit code 0 only when both parts pass.
// Both suites execute the developer's own trusted working tree, including its test and brand scripts.
// Both suites execute the developer's own trusted working tree, including its test and brand scripts.

import { spawn, spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { networkFilter as filterNetworkTests, verifyNetworkReport } from "./network-tests.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));

function run(command, args, cwd) {
	return new Promise((resolve) => {
		const child = spawn(command, args, { cwd, stdio: "inherit" });
		child.on("error", () => resolve(127));
		child.on("close", (code) => resolve(code ?? 1));
	});
}

/** A full copy of the checkout, dependencies included (a copy-on-write clone where the file system has them). */
async function copyCheckout() {
	const parent = mkdtempSync(join(tmpdir(), "upstream-brand-"));
	const copy = join(parent, "checkout");
	const cloned = process.platform === "darwin" ? await run("cp", ["-cR", root.replace(/\/$/, ""), copy], root) : 1;
	if (cloned !== 0) {
		rmSync(copy, { recursive: true, force: true });
		cpSync(root, copy, { recursive: true, verbatimSymlinks: true });
	}
	return { parent, copy };
}

/**
 * With TEST_NETWORK=blocked (a run without outbound network), the tests named in scripts/network-tests.json
 * cannot pass: they are filtered out by name and the names are printed, so the gap is visible in the run.
 */
function networkFilter() {
	if (process.env.TEST_NETWORK !== "blocked") return [];
	const { tests } = JSON.parse(readFileSync(join(root, "scripts/network-tests.json"), "utf8"));
	console.log(`\nTEST_NETWORK=blocked: not run because they need the network (${tests.length}): ${tests.map(entry => entry.fullName).join("; ")}`);
	return filterNetworkTests(tests, true);
}

/** Files a brand owns: the brand file and what `scripts/brand.mjs --apply` generates from it. */
const BRAND_FILES = new Set([
	"brand.json",
	"packages/coding-agent/src/brand.generated.ts",
	"packages/coding-agent/src/brand-prefix.generated.ts",
	"packages/coding-agent/package.json",
	"packages/coding-agent/install-lock/package.json",
	"packages/coding-agent/install-lock/package-lock.json",
]);

/**
 * Proof that the suite in the copy tests this checkout's code: the copy may differ from the working tree in the
 * brand's own files only. Dependencies, build output and git data are identical copies and are not compared.
 */
function onlyBrandFilesDiffer(copy) {
	const result = spawnSync(
		"diff",
		["-rq", "--no-dereference", "-x", "node_modules", "-x", ".git", "-x", "dist", "-x", "target", "-x", ".evidence", root.replace(/\/$/, ""), copy],
		{ encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
	);
	const differing = result.stdout
		.split("\n")
		.filter((line) => line !== "")
		.map((line) => /^Files (.+) and .+ differ$/.exec(line)?.[1]?.slice(root.length) ?? line);
	const unexpected = differing.filter((path) => !BRAND_FILES.has(path));
	console.log(`\nfiles that differ between the working tree and the copy (${differing.length}): ${differing.join(", ")}`);
	if (result.status !== 0 && result.status !== 1) unexpected.push(`diff failed with status ${result.status}`);
	if (unexpected.length > 0) console.error(`the copy differs outside the brand's files: ${unexpected.join(", ")}`);
	return unexpected.length === 0;
}

/** TEST_JSON_REPORT=<file>: vitest also writes its machine-readable result there (used for the skipped-test list). */
function jsonReport(file) {
	return file === undefined ? [] : ["--reporter=default", "--reporter=json", `--outputFile.json=${file}`];
}

async function upstreamSuite() {
	const { parent, copy } = await copyCheckout();
	try {
		const report = resolve(process.env.TEST_JSON_REPORT ?? join(parent, "upstream.json"));
		rmSync(report, { force: true });
		const brand = JSON.parse(readFileSync(join(root, "scripts/brand.upstream.json"), "utf8"));
		// Upstream's own version is the one in its package manifest.
		brand.version = JSON.parse(readFileSync(join(copy, "packages/coding-agent/package.json"), "utf8")).version;
		writeFileSync(join(copy, "brand.json"), `${JSON.stringify(brand, null, "\t")}\n`);
		const applied = await run(process.execPath, ["scripts/brand.mjs", "--apply"], copy);
		if (applied !== 0) return applied;
		if (!onlyBrandFilesDiffer(copy)) return 1;
		console.log(`\n== upstream suite under the upstream brand (copy: ${copy}) ==`);
		// The tests of this engine's own additions assert the shipped brand; they run in part 2.
		const status = await run(
			process.execPath,
			["scripts/test-all.mjs", "--exclude", "**/test/layers/**", ...networkFilter(), ...jsonReport(report), ...process.argv.slice(2)],
			copy,
		);
		if (process.env.TEST_NETWORK === "blocked") verifyNetworkReport(JSON.parse(readFileSync(report, "utf8")), JSON.parse(readFileSync(join(root, "scripts/network-tests.json"), "utf8")).tests, copy);
		return status;
	} finally {
		rmSync(parent, { recursive: true, force: true });
	}
}

async function ownSuite() {
	console.log("\n== this engine's tests under the shipped brand ==");
	const inSync = await run(process.execPath, ["scripts/brand.mjs", "--check"], root);
	if (inSync !== 0) return inSync;
	const agent = join(root, "packages/coding-agent");
	const shared = await run(process.execPath, [join(root, "node_modules/vitest/dist/cli.js"), "--run", "test/layers"], agent);
	const isolated = await run(
		process.execPath,
		[join(root, "node_modules/vitest/dist/cli.js"), "--run", "--config", "vitest.isolated.config.ts", "test/layers"],
		agent,
	);
	return shared !== 0 ? shared : isolated;
}

const upstream = await upstreamSuite();
const own = await ownSuite();
console.log(`\nupstream suite: ${upstream === 0 ? "passed" : "FAILED"}; own suite: ${own === 0 ? "passed" : "FAILED"}`);
process.exitCode = upstream === 0 && own === 0 ? 0 : 1;
