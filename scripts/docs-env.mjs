import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { readText } from "./check-text.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const brand = JSON.parse(readFileSync(`${root}brand.json`, "utf8"));
const names = new Set(["PI_CODING_AGENT_DIR", "PI_CODING_AGENT_SESSION_DIR"]);
function scan(path) {
	for (const entry of readdirSync(path, { withFileTypes: true })) {
		const child = `${path}/${entry.name}`;
		if (entry.isDirectory()) scan(child);
		else if (/\.[cm]?[jt]sx?$/.test(entry.name)) {
			const source = readText(child).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
			for (const match of source.matchAll(/process\.env(?:\?\.)?(?:\.(PI_[A-Z0-9_]+)\b|\[\s*["'](PI_[A-Z0-9_]+)["']\s*\])(?!\s*=(?!=))/g)) names.add(match[1] ?? match[2]);
			for (const match of source.matchAll(/getProviderEnvValue\(\s*["'](PI_[A-Z0-9_]+)["']/g)) names.add(match[1]);
			for (const match of source.matchAll(/\b(?:env|environment)(?:\?\.)?(?:\.(PI_[A-Z0-9_]+)\b|\[\s*["'](PI_[A-Z0-9_]+)["']\s*\])(?!\s*=(?!=))/g)) names.add(match[1] ?? match[2]);
			// Named constants and destructuring also carry environment reads (e.g. ENV_RADIUS_GATEWAY).
			for (const match of source.matchAll(/(?:const|let)\s+(\w+)\s*=\s*["'](PI_[A-Z0-9_]+)["']/g)) {
				if (source.includes(`process.env[${match[1]}]`)) names.add(match[2]);
			}
		}
	}
}
for (const pkg of readdirSync(`${root}packages`, { withFileTypes: true })) {
	if (!pkg.isDirectory()) continue;
	const source = `${root}packages/${pkg.name}/src`;
	if (existsSync(source)) scan(source);
}
const expected = `<!-- Generated from brand.json and packages/*/src by scripts/docs-env.mjs. -->\n# Environment variables\n\nThe public prefix is \`${brand.envPrefix}_\`. Inherited \`PI_*\` variables are ignored.\nThe engine maps public variables to internal compatibility names before startup.\n\n| Variable | Description |\n| --- | --- |\n${[...names].sort().map((name) => `| \`${brand.envPrefix}_${name.slice(3)}\` | ${name.slice(3).toLowerCase().replaceAll("_", " ")} override. |`).join("\n")}\n`;
const path = `${root}docs/ENV.md`;
if (process.argv[2] === "--write") writeFileSync(path, expected);
else if (process.argv[2] === "--check") {
	let actual;
	try { actual = readFileSync(path, "utf8"); } catch (error) { if (error.code !== "ENOENT") throw error; }
	if (actual !== expected) { console.error("Environment documentation drift: run node scripts/docs-env.mjs --write"); process.exitCode = 1; }
} else throw new Error("Use --write or --check");
