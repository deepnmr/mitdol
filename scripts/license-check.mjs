import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readText } from "./check-text.mjs";

// Scan tar's concatenated file contents, not filenames: renaming the GPL binary must not hide it.
const wasmMagic = Buffer.from([0, 97, 115, 109]);
const doomSize = 380169;
const doomSha256 = "571d161956593508cf4ade732ae93753f00484bb526667a8676571cca14dec7d";

export function containsWasm(contents, size, sha256) {
	for (let offset = contents.indexOf(wasmMagic); offset !== -1; offset = contents.indexOf(wasmMagic, offset + 1)) {
		if (offset + size > contents.length) break;
		if (createHash("sha256").update(contents.subarray(offset, offset + size)).digest("hex") === sha256) return true;
	}
	return false;
}

export function checkLicense(root, tarball) {
	const upstream = JSON.parse(readFileSync(resolve(root, "UPSTREAM.json"), "utf8"));
	const license = readText(resolve(root, "LICENSE"));
	const notice = readText(resolve(root, "NOTICE"));
	const errors = [];
	if (!license.split(/\r?\n/).includes("Copyright (c) 2026 Earendil Inc.")) errors.push("Original copyright line missing");
	// An empty or short value would be found in any NOTICE: the record must have a real repository and commit.
	if (typeof upstream.repo !== "string" || !/^https:\/\/\S+$/.test(upstream.repo)) errors.push("UPSTREAM.json repo is not an https URL");
	else if (!notice.split(/\s+/).includes(upstream.repo)) errors.push("NOTICE upstream repository missing");
	if (typeof upstream.commit !== "string" || !/^[0-9a-f]{40}$/.test(upstream.commit)) errors.push("UPSTREAM.json commit is not a 40-digit hash");
	else if (!new RegExp(`(^|[^0-9a-f])${upstream.commit}([^0-9a-f]|$)`).test(notice)) errors.push("NOTICE pinned commit missing");
	if (tarball) {
		const maxBuffer = 256 * 1024 * 1024;
		const entries = execFileSync("tar", ["-tzf", resolve(tarball)], { encoding: "utf8", maxBuffer }).split("\n");
		const excluded = new Set();
		for (const entry of entries) {
			const match = entry.match(/(?:^|\/)(doom-overlay|doom-extension\.png|highlight\.js\/(?:styles|scss))(?:\/|$)/i);
			if (!match || excluded.has(match[1])) continue;
			excluded.add(match[1]);
			errors.push(`Excluded ${match[1] === "doom-overlay" ? "GPL example" : "asset"}: ${entry}`);
		}
		const contents = execFileSync("tar", ["-xOzf", resolve(tarball)], { maxBuffer });
		if (containsWasm(contents, doomSize, doomSha256)) errors.push(`GPL doom.wasm found by SHA-256: ${doomSha256}`);
		for (const name of ["LICENSE", "NOTICE"]) {
			if (!entries.some((entry) => entry.replace(/^\.\//, "") === name || entry === `package/${name}`)) errors.push(`Tarball missing ${name}`);
		}
	}
	return errors;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	try {
		const index = process.argv.indexOf("--tarball");
		if (index !== -1 && !process.argv[index + 1]) throw new Error("--tarball requires a path");
		const errors = checkLicense(fileURLToPath(new URL("../", import.meta.url)), index === -1 ? undefined : process.argv[index + 1]);
		console.log(`License check: ${errors.length ? "FAIL" : "PASS"}${errors.length ? `; ${errors.join("; ")}` : ""}`);
		process.exitCode = errors.length ? 1 : 0;
	} catch (error) {
		console.error(`License check: FAIL; ${error.message}`);
		process.exitCode = 1;
	}
}
