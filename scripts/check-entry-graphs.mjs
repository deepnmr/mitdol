#!/usr/bin/env node
/**
 * Entry points are cost contracts.
 *
 * A package's `exports` map is the only place that says which modules are public, and one stray
 * `export *` can silently make a narrow entry drag an entire barrel: importing a 1-file pure
 * function through a barrel costs ~37 MB of evaluated module graph, and nothing fails until someone
 * measures a process. This walks the value-import graph of every declared entry point and enforces a
 * budget per entry, so that regression fails at commit time instead.
 *
 * Only value imports count. `import type` / `export type` are erased before Node sees them.
 */

import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import * as ts from "typescript/ast";
import { API } from "typescript/sync";
import { readText } from "./check-text.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** Workspace package name -> its source root, so cross-package imports are followed. */
const WORKSPACE = {
	"@earendil-works/chord": "packages/chord/src",
	"@earendil-works/pi-ai": "packages/ai/src",
	"@earendil-works/pi-durable": "packages/durable/src",
	"@earendil-works/pi-agent-core": "packages/agent/src",
	"@earendil-works/pi-codemode": "packages/codemode/src",
	"@earendil-works/pi-telemetry": "packages/telemetry/src",
	"@earendil-works/pi-mcp": "packages/mcp/src",
	"@earendil-works/pi-schema": "packages/schema/src",
	"@earendil-works/pi-tui": "packages/tui/src",
};

/**
 * Budgets are deliberate. Entries with no budget remain unbounded; each listed entry states the
 * graph it is allowed to reach.
 */
const BUDGETS = {
	"packages/schema": {
		// The format checks (vendored from TypeBox, about 40 KB) load only through ./formats.
		".": { maxFiles: 10, forbid: ["schema/src/formats/"] },
	},
	"packages/ai": {
		"./models": {
			// Request telemetry reaches pi-ai's telemetry.ts and pi-telemetry's root (index, noop, metrics, memory).
			// Request identity reaches utils/identity.ts and its version constant.
			maxFiles: 20,
			forbid: ["providers/", "models.generated.ts", "index.ts", "utils/validation.ts", "utils/string-enum.ts"],
			allow: ["packages/telemetry/src/index.ts"],
		},
		"./utils/*": {
			maxFiles: 3,
			forbid: ["providers/", "api/", "index.ts"],
			overrides: {
				// Tool argument validation runs on pi-schema: its validator, coercion and format checks (the checks TypeBox's
				// validator ran by default). TypeBox, an external package, was not counted before.
				"./utils/validation": { maxFiles: 42, forbid: ["providers/", "api/", "packages/ai/src/index.ts"] },
			},
		},
	},
	"packages/mcp": {
		// The config schema's builders load only through ./config-schema: the root imports its types, never its values.
		// The root's 18 files: the client, its transports and protocol, the config validator, and the tool helpers.
		".": { maxFiles: 18, forbid: ["packages/schema/src/", "mcp/src/config-schema.ts"] },
	},
	"packages/codemode": {
		// Node and Bun users never load the Cloudflare entry, which imports the `cloudflare:workers` built-in.
		".": { maxFiles: 12, forbid: ["codemode/src/cloudflare.ts"] },
		// Runtimes without Node built-ins (Workers, browsers) import these; neither may reach the worker-thread host
		// or the file-based wasm loader.
		"./portable": {
			maxFiles: 8,
			forbid: ["codemode/src/index.ts", "runtime/host.ts", "runtime/worker.ts", "codemode/src/wasm.ts"],
		},
		"./cloudflare": {
			maxFiles: 9,
			forbid: ["codemode/src/index.ts", "runtime/host.ts", "runtime/worker.ts", "codemode/src/wasm.ts"],
		},
	},
	"packages/durable": {
		".": {
			// Tool argument validation reaches pi-schema (validator, coercion and format checks; 39 files that replace
			// TypeBox, which this walk did not count); provider-session creation reaches pi-ai's lean UUID utility; the
			// memory and SQLite storages share scan order and cursor handling. Values from Chord's root (copyJson,
			// replicatedState) reach its host runtime through the root barrel. Chord's context reaches pi-telemetry's root
			// (index, noop, metrics, memory) for its NOOP telemetry default; harness/telemetry.ts is Durable's schema.
			// The Harness's request identity reaches pi-ai's utils/identity.ts and its version constant. Partial commits
			// parse streamed tool-call arguments with pi-ai's utils/streaming-json.ts (and its json-parse.ts) to append what
			// argument strings grew by (harness/partial-changes.ts). Chord's watches fold pending ops with Delta's
			// pending queue (delta/pending.ts). `registryReader` (harness/registry-reader.ts) reads a Chord v2 registry
			// value through type-only imports. The Session caches hot Storage reads (session/cached-storage.ts) and keeps
			// each conversation's newest entry and head marker (session/conversation-tails.ts). Group commit sends batches
			// through `commit()`, or one `commit()` each (storage/commit-batch.ts), from a writer off the Session line
			// (session/writer.ts) that gates reads by the keys of unpublished writes (session/keys.ts).
			maxFiles: 123,
			forbid: [
				"packages/ai/src/index.ts",
				"packages/ai/src/utils/string-enum.ts",
				// The image processors (WebAssembly) load only through `./images` and `./images/pi-images`.
				"packages/durable/src/images/",
			],
		},
		// The file tools reach their environment helpers and the Harness definitions they need, not the Harness itself,
		// and pi-schema's root for their schema builders (10 files; its format checks stay out).
		"./tools": { maxFiles: 27, forbid: ["packages/durable/src/images/", "packages/schema/src/formats/"] },
		// pi-images' processor (6 files, 7 for the Workers entry): the shared policy and the header readers, never
		// Photon's processor, whose 1.9 MB wasm a Workers bundle of `/images/pi-images/cloudflare` would otherwise carry.
		"./images/pi-images": {
			maxFiles: 6,
			forbid: ["packages/durable/src/images/index.ts", "packages/durable/src/images/node.ts"],
		},
		"./images/pi-images/cloudflare": {
			maxFiles: 7,
			forbid: ["packages/durable/src/images/index.ts", "packages/durable/src/images/node.ts"],
		},
		// The fit-images extension hooks the Harness's tool task, so it reaches most of the root's graph (what a Harness
		// user loads anyway); the processors stay behind `./images` and `./images/pi-images`. The tool task resolves a
		// pending namespace's tools (harness/namespaces.ts) by pi-codemode's name matching (`/names`, one file).
		"./images/fit": {
			maxFiles: 103,
			forbid: [
				"packages/durable/src/images/index.ts",
				"packages/durable/src/images/node.ts",
				"packages/durable/src/images/pi-images/",
			],
		},
	},
};

const SPEC = /(?:^|\n)\s*(?:import|export)\s+(?!type\s)([^;]*?\sfrom\s*)?["']([^"']+)["']/g;

function resolveSpec(spec, fromFile) {
	if (spec.startsWith("node:")) return null;
	if (spec.startsWith(".")) {
		const base = resolve(dirname(fromFile), spec);
		for (const candidate of [base, `${base}.ts`, `${base}/index.ts`]) {
			if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
		}
		return null;
	}
	for (const [name, src] of Object.entries(WORKSPACE)) {
		if (spec === name) return resolve(ROOT, src, "index.ts");
		if (!spec.startsWith(`${name}/`)) continue;
		const tail = spec.slice(name.length + 1);
		for (const candidate of [`${tail}.ts`, `${tail}/index.ts`, tail]) {
			const file = resolve(ROOT, src, candidate);
			if (existsSync(file) && statSync(file).isFile()) return file;
		}
	}
	return null; // external dependency: not part of the workspace graph
}

function walk(entryFile) {
	const seen = new Set();
	const queue = [entryFile];
	while (queue.length > 0) {
		const file = queue.pop();
		if (seen.has(file) || file.endsWith(".json")) continue;
		seen.add(file);
		for (const match of readText(file).matchAll(SPEC)) {
			const target = resolveSpec(match[2], file);
			if (target) queue.push(target);
		}
	}
	return seen;
}

/** `./dist/harness/context.js` in the exports map is `src/harness/context.ts` on disk. */
function sourceFor(pkgDir, distPath) {
	const rel = distPath.replace(/^\.\/dist\//, "").replace(/\.js$/, ".ts");
	const file = resolve(ROOT, pkgDir, "src", rel);
	return existsSync(file) ? file : undefined;
}

function expand(pkgDir, entry, target) {
	if (!entry.includes("*")) return [[entry, target]];
	const dir = resolve(ROOT, pkgDir, "src", dirname(target.replace(/^\.\/dist\//, "")));
	if (!existsSync(dir)) return [];
	return readdirSync(dir)
		.filter((name) => name.endsWith(".ts"))
		.map((name) => [entry.replace("*", name.replace(/\.ts$/, "")), target.replace("*", name.replace(/\.ts$/, ""))]);
}

/** First runtime module declaration, ignoring comments, strings and type-only imports. */
export function firstModule(source) {
	using api = new API();
	using lease = api.createSourceFile(resolve(ROOT, "entry.ts"), source);
	const file = lease.sourceFile;
	for (const statement of file.statements) {
		if (ts.isImportDeclaration(statement) && !statement.importClause?.isTypeOnly) return statement.moduleSpecifier.text;
		if (ts.isExportDeclaration(statement) && !statement.isTypeOnly && statement.moduleSpecifier) return statement.moduleSpecifier.text;
	}
}

/** Detect writes to internal PI variables, including process/environment aliases and computed writes. */
export function writesInternalEnvironment(source) {
	using api = new API();
	using lease = api.createSourceFile(resolve(ROOT, "entry.ts"), source);
	const file = lease.sourceFile;
	const processes = new Set(["process"]);
	const environments = new Set();
	const mutators = new Set();
	const unwrap = (node) => {
		while (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isNonNullExpression(node) || node.kind === ts.SyntaxKind.TypeAssertionExpression) node = node.expression;
		return node;
	};
	const property = (node) => ts.isPropertyAccessExpression(node) ? node.name.text : ts.isElementAccessExpression(node) && ts.isStringLiteral(node.argumentExpression) ? node.argumentExpression.text : undefined;
	const access = (node) => ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node);
	const isProcess = (input) => {
		const node = unwrap(input);
		return (ts.isIdentifier(node) && processes.has(node.text)) || (access(node) && property(node) === "process" && ts.isIdentifier(unwrap(node.expression)) && ["global", "globalThis"].includes(unwrap(node.expression).text));
	};
	const isEnvironment = (input) => {
		const node = unwrap(input);
		return (ts.isIdentifier(node) && environments.has(node.text)) || (access(node) && isProcess(node.expression) && property(node) === "env");
	};
	// Fixed point includes aliases declared after use and aliases of aliases; a shadowed alias is conservatively
	// rejected by this source policy rather than allowing an untracked environment mutation.
	let changed = true;
	while (changed) {
		changed = false;
		const alias = (node) => {
			if (ts.isImportDeclaration(node) && ["process", "node:process"].includes(node.moduleSpecifier.text) && !node.importClause?.isTypeOnly) {
				const clause = node.importClause;
				if (clause?.name) processes.add(clause.name.text);
				const bindings = clause?.namedBindings;
				if (bindings && ts.isNamespaceImport(bindings)) processes.add(bindings.name.text);
				if (bindings && ts.isNamedImports(bindings)) for (const entry of bindings.elements) if (!entry.isTypeOnly && (entry.propertyName?.text ?? entry.name.text) === "env") environments.add(entry.name.text);
			}
			if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isObjectLiteralExpression(unwrap(node.left)) && isProcess(node.right)) {
				for (const entry of unwrap(node.left).properties) {
					const name = ts.isShorthandPropertyAssignment(entry) ? entry.name : ts.isPropertyAssignment(entry) ? unwrap(entry.initializer) : undefined;
					if (entry.name?.text === "env" && name && ts.isIdentifier(name) && !environments.has(name.text)) { environments.add(name.text); changed = true; }
				}
			}
			if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(node.left)) {
				const set = isProcess(node.right) ? processes : isEnvironment(node.right) ? environments : undefined;
				if (set && !set.has(node.left.text)) { set.add(node.left.text); changed = true; }
			}
			if (ts.isVariableDeclaration(node) && node.initializer) {
				if (ts.isIdentifier(node.name) && access(node.initializer) && ["set", "assign", "defineProperty", "defineProperties", "deleteProperty"].includes(property(node.initializer))) mutators.add(node.name.text);
				if (ts.isIdentifier(node.name)) {
					const set = isProcess(node.initializer) ? processes : isEnvironment(node.initializer) ? environments : undefined;
					if (set && !set.has(node.name.text)) { set.add(node.name.text); changed = true; }
				} else if (ts.isObjectBindingPattern(node.name) && isProcess(node.initializer)) {
					for (const entry of node.name.elements) if ((entry.propertyName?.text ?? entry.name.text) === "env" && ts.isIdentifier(entry.name) && !environments.has(entry.name.text)) { environments.add(entry.name.text); changed = true; }
				}
			}
			node.forEachChild(alias);
		};
		alias(file);
	}
	const internal = (input) => {
		const node = unwrap(input);
		if (isEnvironment(node)) return true;
		if (access(node)) return isEnvironment(node.expression) && (property(node) === undefined || property(node).startsWith("PI_"));
		if (ts.isArrayLiteralExpression(node)) return node.elements.some(internal);
		if (ts.isObjectLiteralExpression(node)) return node.properties.some((entry) => ts.isPropertyAssignment(entry) ? internal(entry.initializer) : ts.isSpreadAssignment(entry) && internal(entry.expression));
		if (ts.isSpreadElement(node)) return internal(node.expression);
		if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) return internal(node.left);
		return false;
	};
	let found = false;
	const visit = (node) => {
		if (ts.isBinaryExpression(node) && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && node.operatorToken.kind <= ts.SyntaxKind.LastAssignment && internal(node.left)) found = true;
		if ((ts.isForOfStatement(node) || ts.isForInStatement(node)) && internal(node.initializer)) found = true;
		if ((ts.isDeleteExpression(node) || ((ts.isPostfixUnaryExpression(node) || ts.isPrefixUnaryExpression(node)) && [ts.SyntaxKind.PlusPlusToken, ts.SyntaxKind.MinusMinusToken].includes(node.operator))) && internal(node.expression ?? node.operand)) found = true;
		if (ts.isCallExpression(node) && access(node.expression) && ["assign", "defineProperty", "defineProperties", "set", "deleteProperty"].includes(property(node.expression)) && node.arguments[0] && isEnvironment(node.arguments[0])) found = true;
		if (ts.isCallExpression(node) && node.arguments.some(isEnvironment) && (ts.isArrowFunction(unwrap(node.expression)) || ts.isFunctionExpression(unwrap(node.expression)) || (ts.isIdentifier(node.expression) && mutators.has(node.expression.text)))) found = true;
		node.forEachChild(visit);
	};
	visit(file);
	return found;
}

function check() {
let failures = 0;
// Environment normalization is an engine-entry contract; SDK imports must not rewrite their host's environment.
for (const entry of ["cli.ts", "bun/cli.ts", "rpc-entry.ts"]) {
	const source = readText(resolve(ROOT, "packages/coding-agent/src", entry));
	const expected = `${entry.startsWith("bun/") ? "../" : "./"}brand-env.ts`;
	if (firstModule(source) !== expected) {
		console.error(`${entry} must import brand-env.ts first`);
		failures++;
	}
}
for (const file of readdirSync(resolve(ROOT, "packages/coding-agent/src"), { recursive: true })) {
	if (!/\.[cm]?[jt]sx?$/.test(file)) continue;
	const source = readText(resolve(ROOT, "packages/coding-agent/src", file));
	// PI_ is the engine's internal namespace regardless of the public brand prefix.
	// The Linux Bun bootstrap restores the entire inherited environment before brand normalization.
	// Opened-session startup consumes and deletes its one-shot credentials, including the internal aliases.
	const checked = file === "layers/sessions.ts" ? source.replace(/delete process\.env\.(?:PI_OPENED_SESSION(?:_TOKEN)?);|delete process\.env\[`\$\{BRAND\.envPrefix\}_OPENED_SESSION(?:_TOKEN)?`\];/g, "") : source;
	if (!["brand-env.ts", "bun/restore-sandbox-env.ts"].includes(file) && writesInternalEnvironment(checked)) {
		console.error(`${file} must set internal environment variables through setEngineVariable`);
		failures++;
	}
}
for (const [pkgDir, budgets] of Object.entries(BUDGETS)) {
	const manifest = JSON.parse(readFileSync(resolve(ROOT, pkgDir, "package.json"), "utf8"));
	for (const [entry, budget] of Object.entries(budgets)) {
		const declared = manifest.exports?.[entry];
		if (!declared) {
			console.error(`${pkgDir} declares no export "${entry}" but a budget exists for it`);
			failures += 1;
			continue;
		}
		const target = typeof declared === "string" ? declared : declared.import;
		for (const [name, distPath] of expand(pkgDir, entry, target)) {
			// A wildcard entry's budget applies to every file it exports, unless `overrides` names that file.
			const limits = budget.overrides?.[name] ?? budget;
			const source = sourceFor(pkgDir, distPath);
			if (!source) {
				console.error(`${pkgDir} export "${name}" points at ${distPath}, which has no source file`);
				failures += 1;
				continue;
			}
			const graph = [...walk(source)].map((file) => relative(ROOT, file).split(sep).join("/"));
			if (graph.length > limits.maxFiles) {
				console.error(
					`${pkgDir} export "${name}" reaches ${graph.length} files, budget ${limits.maxFiles}\n` +
						graph.map((file) => `    ${file}`).join("\n"),
				);
				failures += 1;
			}
			for (const pattern of limits.forbid ?? []) {
				const hit = graph.filter((file) => file.includes(pattern) && !(limits.allow ?? []).some((allowed) => file.endsWith(allowed)));
				if (hit.length > 0) {
					console.error(`${pkgDir} export "${name}" must not reach ${pattern}:\n${hit.map((f) => `    ${f}`).join("\n")}`);
					failures += 1;
				}
			}
		}
	}
}

if (failures > 0) {
	console.error(`\n${failures} entry-point budget violation(s).`);
	process.exit(1);
}
console.log("Entry point graphs are within budget.");
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) check();
