import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { readText } from "./check-text.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
// The names to look for come from brand.json (engine name, command, display name, package name, level names)
// and from the product commands of the example layers, so the scan follows a rename.
const brand = JSON.parse(readFileSync(`${root}brand.json`, "utf8"));
const layerCommands = (existsSync(`${root}examples/layers`) ? readdirSync(`${root}examples/layers`, { withFileTypes: true }) : [])
	.filter((entry) => entry.isDirectory() && existsSync(`${root}examples/layers/${entry.name}/layer.json`))
	.map((entry) => JSON.parse(readFileSync(`${root}examples/layers/${entry.name}/layer.json`, "utf8")).product?.command)
	.filter((command) => typeof command === "string");
const names = [...new Set([brand.name, brand.command, brand.displayName, brand.packageName, ...brand.levels, ...layerCommands].map((name) => name.toLowerCase()))];
const pattern = new RegExp(names.map((name) => `\\b${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).join("|"), "i");
// The install lock and the root lock file are generated from package.json, whose brand fields are generated
// from brand.json.
const excluded = new Set(["docs", "examples/layers", "packages/coding-agent/test/layers", "packages/coding-agent/install-lock", "package-lock.json"]);
// Installation instructions and the product's own release notes must name the shipped command.
const releaseNotes = `${brand.name}-changelog.md`;
const productDocs = new Set(["README.md", "packages/coding-agent/README.md", `packages/coding-agent/docs/${releaseNotes}`]);
const engineNames = new Set([brand.name, brand.command, brand.displayName, brand.packageName].map(name => name.toLowerCase()));
const productPattern = new RegExp(pattern.source, "gi");
/** The line of `repository.url` in a manifest, or -1; the same text anywhere else is not it. */
function repositoryAddress(text) {
	const { repository } = JSON.parse(text);
	if (!/^git\+https:\/\/github\.com\/[\w.-]+\/[\w.-]+\.git$/.test(repository?.url ?? "")) return -1;
	const lines = text.split("\n"), start = lines.indexOf('\t"repository": {');
	const at = lines.findIndex((line, index) => index > start && line.replace(/,$/, "") === `\t\t"url": ${JSON.stringify(repository.url)}`);
	return start !== -1 && at !== -1 && !lines.slice(start, at).includes("\t},") ? at : -1;
}
function scan(dir = "") {
	for (const entry of readdirSync(`${root}${dir}`, { withFileTypes: true })) {
		const path = dir ? `${dir}/${entry.name}` : entry.name;
		if (["node_modules", "dist", ".git"].includes(entry.name) || excluded.has(path) || path === "brand.json") continue;
		if (entry.isSymbolicLink()) { console.log(`brand scan excluded symlink: ${path}`); continue; }
		if (entry.isDirectory()) { if (entry.name !== "target") scan(path); continue; }
		if (!/\.(?:[cm]?[jt]sx?|json|sh|rs|toml|md|yaml|yml|html|css)$/.test(path)) continue;
		const text = readText(`${root}${path}`);
		if (text.startsWith("// Generated from brand.json")) continue;
		text.split("\n").forEach((line, index) => {
			// Only the exact link to the release notes is exempt in the navigation catalog.
			if (path === "packages/coding-agent/docs/docs.json" && line.trim() === `"path": "${releaseNotes}"`) return;
			if (productDocs.has(path) && [...line.matchAll(productPattern)].every(match => engineNames.has(match[0].toLowerCase()))) return;
			// Only the address in the manifest's repository field: public documentation, not a setting of the engine.
			if (path === "packages/coding-agent/package.json" && index === repositoryAddress(text)) return;
			// Only generated fields are exempt in the otherwise hand-maintained package manifest.
			if (path === "packages/coding-agent/package.json" && /"(?:name|configDir)":|^\s*"[^" ]+": "dist\/bundle\/cli\.js"/.test(line) && text.includes('"_brandGenerated": "Generated from brand.json')) return;
			if (pattern.test(line)) { console.error(`${path}:${index + 1}: ${line.trim()}`); process.exitCode = 1; }
		});
	}
}
scan();
