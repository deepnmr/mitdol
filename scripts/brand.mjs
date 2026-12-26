import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const brand = JSON.parse(readFileSync(`${root}brand.json`, "utf8"));
const mode = process.argv[2];
if (!["--apply", "--check"].includes(mode)) throw new Error("Use --apply or --check");
for (const object of [brand, brand.services]) {
	for (const key of Object.keys(object)) if (!/^[A-Za-z_$][\w$]*$/.test(key) || ["__proto__", "constructor", "prototype"].includes(key)) throw new Error(`Invalid brand identifier: ${JSON.stringify(key)}`);
}
for (const [key, pattern] of Object.entries({ command: /^[a-z][a-z0-9-]*$/, configDir: /^(?!\.\.?$)[A-Za-z0-9_.-]+$/, envPrefix: /^[A-Z][A-Z0-9_]*$/ })) {
	if (typeof brand[key] !== "string" || !pattern.test(brand[key])) throw new Error(`Invalid brand ${key}`);
}
const value = `{
${Object.entries(brand).filter(([key]) => key !== "services").map(([key, value]) => `\t${JSON.stringify(key)}: ${Array.isArray(value) ? `[${value.map((item) => JSON.stringify(item)).join(", ")}]` : JSON.stringify(value)},`).join("\n")}
\t"services": {
${Object.entries(brand.services).map(([key, value]) => `\t\t${JSON.stringify(key)}: ${JSON.stringify(value)},`).join("\n")}
\t},
}`;
const packagePath = `${root}packages/coding-agent/package.json`;
const pkg = JSON.parse(readFileSync(packagePath, "utf8"));
const generated = `// Generated from brand.json by scripts/brand.mjs. Do not edit.\nexport const BRAND: {\n\treadonly name: string;\n\treadonly command: string;\n\treadonly displayName: string;\n\treadonly productName: string;\n\treadonly configDir: string;\n\treadonly envPrefix: string;\n\treadonly packageName: string;\n\treadonly version: string;\n\treadonly levels: readonly string[];\n\treadonly services: {\n${Object.entries(brand.services).map(([key, value]) => `\t\treadonly ${JSON.stringify(key)}: ${typeof value === "boolean" ? "boolean" : "string | null"};`).join("\n")}\n\t};\n} = ${value} as const;\n\nexport const BRAND_BASE_VERSION: string = ${JSON.stringify(pkg.version)};\n`;
pkg.bin = { [brand.command]: Object.values(pkg.bin)[0] };
// As upstream's manifest does, `piConfig` carries the settings folder only; the name comes from the constants.
pkg.piConfig = { configDir: brand.configDir };
pkg._brandGenerated = "Generated from brand.json by scripts/brand.mjs: bin, piConfig";
for (const [path, expected] of [
	[`${root}packages/coding-agent/src/brand.generated.ts`, generated],
	// Imported by brand-env.ts alone, so that module depends on nothing else and a bundler keeps it first.
	[
		`${root}packages/coding-agent/src/brand-prefix.generated.ts`,
		`// Generated from brand.json by scripts/brand.mjs. Do not edit.\nexport const ENV_PREFIX: string = ${JSON.stringify(brand.envPrefix)};\n`,
	],
	[packagePath, `${JSON.stringify(pkg, null, "\t")}\n`],
]) {
	let actual;
	try { actual = readFileSync(path, "utf8"); } catch (error) { if (error.code !== "ENOENT") throw error; }
	// Biome removes unnecessary property quotes. Both spellings identify the same validated key.
	const formatted = (text) => text?.replace(/^(\s*(?:readonly )?)"([A-Za-z_$][\w$]*)":/gm, "$1$2:");
	if (formatted(actual) === formatted(expected)) continue;
	if (mode === "--apply") writeFileSync(path, expected);
	else { console.error(`Brand drift: ${path.slice(root.length)}`); process.exitCode = 1; }
}
// The install lock repeats the command name from package.json: regenerate it with the same step, or check it.
const lock = spawnSync(process.execPath, [`${root}scripts/generate-coding-agent-install-lock.mjs`, ...(mode === "--check" ? ["--check"] : [])], { cwd: root, stdio: "inherit" });
if (lock.status !== 0) process.exitCode = 1;
