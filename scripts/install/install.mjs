#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { installTarball } from "../../packages/coding-agent/src/layers/release/install.ts";

try {
	const { values } = parseArgs({ options: { tarball: { type: "string" }, home: { type: "string" } } });
	if (!values.tarball || !values.home) throw new Error("Usage: install.mjs --tarball <tgz> --home <dir>");
	const brand = JSON.parse(readFileSync(fileURLToPath(new URL("../../brand.json", import.meta.url)), "utf8"));
	const version = await installTarball(values.tarball, values.home, brand);
	console.log(`Installed ${brand.command} ${version}`);
} catch (error) {
	console.error(error instanceof Error ? error.message : String(error));
	process.exitCode = 1;
}
