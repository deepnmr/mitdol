// The layer API's recorded surface and its reference document.
//
//   node scripts/layer-api.mjs --check   exit 1 when the surface differs from the record, or the document is stale
//   node scripts/layer-api.mjs --write   rewrite the record and the document; refuses when the surface changed
//                                        but ENGINE_API_VERSION did not (bump the version first)
//
// Surface = the public type files with comments and layout removed, so wording and formatting can change freely
// while any change of a name, field or type shows up. `--root <dir>` runs against another checkout (tests).

import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { readText } from "./check-text.mjs";

const rootIndex = process.argv.indexOf("--root");
const ROOT = rootIndex >= 0 ? process.argv[rootIndex + 1] : fileURLToPath(new URL("../", import.meta.url));
const LAYERS = join(ROOT, "packages/coding-agent/src/layers");
/** The files that make up the public surface, in document order. */
const SURFACE_FILES = ["api-types.ts", "events.ts", "errors.ts", "manifest.ts"];
const SNAPSHOT = join(LAYERS, "api.snapshot.json");
const DOCUMENT = join(ROOT, "docs/LAYER-API.md");
const mode = process.argv.find((argument) => argument === "--check" || argument === "--write");
if (mode === undefined) {
	console.error("Use --check or --write");
	process.exit(2);
}

/** Source text without comments, with every run of whitespace collapsed. */
function normalize(source) {
	return source
		.replace(/\/\*[\s\S]*?\*\//g, "")
		.replace(/^\s*\/\/.*$/gm, "")
		.replace(/\s+/g, " ")
		.trim();
}

/** Exported declarations of a file with the doc comment directly above each one. */
function declarations(source) {
	const found = [];
	const pattern = /(?:\/\*\*([\s\S]*?)\*\/\s*)?^export (?:declare )?(interface|type|const|function|class) ([A-Za-z0-9_]+)/gm;
	for (const match of source.matchAll(pattern)) {
		const comment = (match[1] ?? "")
			.split("\n")
			.map((line) => line.replace(/^\s*\*? ?/, "").trim())
			.filter((line) => line !== "")
			.join(" ");
		found.push({ kind: match[2], name: match[3], comment, start: match.index + match[0].lastIndexOf("export") });
	}
	return found;
}

/** The text of one declaration: from `export` to the line that closes it. */
function bodyOf(source, start) {
	const rest = source.slice(start);
	const end = /\n(?:\}|\];|\);|[^\n]*;)\n(?=\n|\/\*\*|\/\/|export |$)/.exec(rest);
	return (end === null ? rest : rest.slice(0, end.index + end[0].length)).trimEnd();
}

const version = /ENGINE_API_VERSION = "([^"]+)"/.exec(readFileSync(join(LAYERS, "version.ts"), "utf8"))?.[1];
if (version === undefined) throw new Error("ENGINE_API_VERSION not found in version.ts");
const sources = SURFACE_FILES.map((file) => ({ file, source: readText(join(LAYERS, file)) }));
const surface = {
	version,
	files: Object.fromEntries(sources.map(({ file, source }) => [file, createHash("sha256").update(normalize(source)).digest("hex")])),
	exports: sources.flatMap(({ source }) => declarations(source).map((declaration) => declaration.name)).sort(),
};

const undocumented = [];
const sections = sources.map(({ file, source }) => {
	const entries = declarations(source).map((declaration) => {
		if (declaration.comment === "") undocumented.push(`${file}: ${declaration.name}`);
		return `### ${declaration.name}\n\n${declaration.comment}\n\n\`\`\`ts\n${bodyOf(source, declaration.start)}\n\`\`\`\n`;
	});
	return `## ${file}\n\n${entries.join("\n")}`;
});
const document = `# 층 API (LAYER-API)

이 문서는 \`packages/coding-agent/src/layers/\` 의 공개 형식 파일에서 생성한다(\`node scripts/layer-api.mjs --write\`). 손으로 고치지 않는다.
층 API 버전: \`${version}\`. 공개 기호 ${surface.exports.length}개.

층은 설정 함수 하나를 기본으로 내보내고, 엔진은 그 함수에 \`LayerApi\` 객체 하나를 넘긴다. 쓰는 법과 예시는 \`docs/LAYERS.md\` 에 있다.

${sections.join("\n")}`;

const recorded = existsSync(SNAPSHOT) ? JSON.parse(readFileSync(SNAPSHOT, "utf8")) : undefined;
const sameSurface = recorded !== undefined && SURFACE_FILES.every((file) => recorded.files[file] === surface.files[file]);
const problems = [...undocumented.map((name) => `no doc comment: ${name}`)];

if (mode === "--write") {
	if (recorded !== undefined && !sameSurface && recorded.version === version) {
		problems.push(`the surface changed but ENGINE_API_VERSION is still ${version}: bump it first`);
	}
	if (problems.length === 0) {
		const boundary = realpathSync(ROOT);
		for (const path of [SNAPSHOT, DOCUMENT]) {
			const parent = realpathSync(dirname(path));
			if (parent !== boundary && !parent.startsWith(`${boundary}${sep}`)) throw new Error(`Output parent escapes checkout: ${path}`);
			try {
				if (!lstatSync(path).isFile()) throw new Error(`Output must be a regular file without symlinks: ${path}`);
			} catch (error) { if (error.code !== "ENOENT") throw error; }
		}
		writeFileSync(SNAPSHOT, `${JSON.stringify(surface, null, "\t")}\n`);
		writeFileSync(DOCUMENT, document);
		console.log(`layer API ${version}: ${surface.exports.length} exports recorded`);
	}
} else {
	if (recorded === undefined) problems.push("no recorded surface: run --write");
	else if (!sameSurface) problems.push(`the surface differs from the record (${recorded.version}): bump ENGINE_API_VERSION and run --write`);
	else if (recorded.version !== version) problems.push(`the record says ${recorded.version}, version.ts says ${version}: run --write`);
	if (!existsSync(DOCUMENT) || readFileSync(DOCUMENT, "utf8") !== document) problems.push("docs/LAYER-API.md is stale: run --write");
	if (problems.length === 0) console.log(`layer API ${version}: surface and document are in sync (${surface.exports.length} exports)`);
}
for (const problem of problems) console.error(problem);
process.exit(problems.length === 0 ? 0 : 1);
