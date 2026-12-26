// Run with the coding agent's source resolver. Never rewrite the upstream fixtures in the checkout.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { renderConfigSchemas } from "../../packages/coding-agent/scripts/generate-schemas.ts";

const [mode, destination] = process.argv.slice(2);
if (!destination || !["stage", "verify"].includes(mode)) throw new Error("Expected stage <payload> or verify <archive>");
const schemas = renderConfigSchemas();
if (schemas.size !== 5) throw new Error(`Expected five schemas, received ${schemas.size}`);
if (mode === "stage") mkdirSync(join(destination, "schemas"), { recursive: true });
for (const [path, content] of schemas) {
	if (mode === "stage") {
		writeFileSync(join(destination, path), content);
	} else {
		const actual = execFileSync("tar", ["-xOzf", destination, `package/${path}`], { encoding: "utf8" });
		if (actual !== content) throw new Error(`Packaged schema differs from the release build: ${path}`);
		console.log(`Verified ${path}`);
	}
}
