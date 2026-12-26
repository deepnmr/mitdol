// Section K: tests, documents, licence, and what is in the repository.

import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { ROOT, run, UPSTREAM, verdict } from "../lib.mjs";

const node = process.execPath;
const REQUIRED_DOCS = [
	"IDEAL",
	"CHECKLIST",
	"SENPI-DIFF",
	"GAPS",
	"LAYERS",
	"LAYER-API",
	"ENV",
	"INSTALL",
	"UPSTREAM",
	"SKIPPED-TESTS",
];

/** Names and links come from the repository: a control character in one must not act on a terminal or forge a line. */
const visible = (line) => line.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, char => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`);

/** Relative links and backquoted repository paths of a document that point at nothing. */
function brokenReferences(file) {
	if (!lstatSync(file).isFile()) return [visible(`${file}: document is not a regular file`)];
	const broken = [];
	const base = realpathSync(ROOT);
	if (!realpathSync(file).startsWith(base + sep)) return [visible(`${file}: document escapes repository`)];
	const text = readFileSync(file, "utf8");
	const contained = (target) => {
		if (!(target === resolve(ROOT) || target.startsWith(resolve(ROOT) + sep))) return false;
		if (!existsSync(target)) return false;
		const actual = realpathSync(target);
		return actual === base || actual.startsWith(base + sep);
	};
	for (const match of text.matchAll(/\]\((?!https?:|#|mailto:)([^)\s]+)\)/g)) {
		const target = resolve(dirname(file), match[1].split("#")[0]);
		if (!contained(target)) broken.push(`${file}: link ${match[1]}`);
	}
	for (const match of text.matchAll(/`((?:docs|scripts|packages|examples)\/[A-Za-z0-9_./-]+)`/g)) {
		const path = match[1].replace(/\/$/, "");
		if (!contained(resolve(ROOT, path))) broken.push(`${file}: path ${match[1]}`);
	}
	return broken.map(visible);
}

export const K = {
	K6: {
		title: "the required documents exist and every repository path in the documents exists",
		run: async () => {
			const missing = REQUIRED_DOCS.filter((name) => !existsSync(join(ROOT, "docs", `${name}.md`)));
			const documents = readdirSync(join(ROOT, "docs"))
				.filter((name) => name.endsWith(".md"))
				.map((name) => join(ROOT, "docs", name));
			const broken = [...documents, join(ROOT, "examples/layers/README.md")].flatMap(brokenReferences);
			return verdict({ "0 missing documents": missing.length === 0, "0 broken links or paths": broken.length === 0 }, [
				...missing.map((name) => `missing docs/${name}.md`),
				...broken.slice(0, 40),
			]);
		},
	},
	K7: {
		title: "upstream copyright kept, NOTICE names the origin, both files are in the install tarball",
		run: async () => {
			const tarball = process.env.CHECKLIST_TARBALL;
			const args = ["scripts/license-check.mjs", ...(tarball === undefined ? [] : ["--tarball", tarball])];
			const result = await run(node, args);
			const license = readFileSync(join(ROOT, "LICENSE"), "utf8");
			const notice = readFileSync(join(ROOT, "NOTICE"), "utf8");
			return verdict(
				{
					"license-check exits 0": result.code === 0,
					"LICENSE keeps the upstream copyright line": license.includes("Copyright (c) 2026 Earendil Inc."),
					"NOTICE names the upstream repository and the pinned commit":
						notice.includes(UPSTREAM.repo) && notice.includes(UPSTREAM.commit),
					"tarball given and checked (set CHECKLIST_TARBALL)": tarball !== undefined && existsSync(tarball),
				},
				[result.stdout.trim(), result.stderr.trim(), `tarball: ${tarball ?? "(not set)"}`],
			);
		},
	},
	K8: {
		title: "no reference-fork code: 0 runs of 3+ matching lines; every single-line match judged an idiom",
		run: async () => {
			const result = await run(node, ["scripts/senpi-overlap.mjs"], { timeoutMs: 600_000 });
			const summary = /runs>=3: (\d+); single-line matches: (\d+); (PASS|FAIL)/.exec(result.stdout);
			const verdictsFile = join(ROOT, "docs/overlap-verdicts.json");
			const verdicts = existsSync(verdictsFile) ? JSON.parse(readFileSync(verdictsFile, "utf8")) : {};
			// The script prints one line per match: "<path>:<line>: <text>".
			const singles = result.stdout
				.split("\n")
				.map((line) => /^\s*(\S+?:\d+):\s+(.*)$/.exec(line))
				.filter((match) => match !== null);
			// A verdict is keyed by the line's text, so it survives line-number shifts; a new matching line needs a
			// new verdict before this item passes again.
			const unjudged = singles.filter((match) => !Object.hasOwn(verdicts, match[2].trim()) || !["idiom", "copied"].includes(verdicts[match[2].trim()]));
			const copied = singles.filter((match) => verdicts[match[2].trim()] === "copied");
			return verdict(
				{
					"overlap script exits 0": result.code === 0,
					"reference source lines were compared": /^reference lines read: [1-9]\d*$/m.test(result.stdout),
					"0 runs of 3 or more lines": summary !== null && summary[1] === "0",
					"every printed match was read (as many lines as the summary counts)": summary !== null && singles.length === Number(summary[2]),
					"every single-line match has a verdict": unjudged.length === 0,
					"0 lines judged copied": copied.length === 0,
				},
				[
					summary?.[0] ?? result.stdout.trim().slice(-300),
					...unjudged.slice(0, 40).map((match) => `no verdict: ${match[1]} ${match[2]}`),
				],
			);
		},
	},
	K9: {
		title: "no forbidden vendor folder in the repository or the reference trees",
		run: async () => {
			const result = await run(node, ["scripts/forbidden-dirs.mjs"]);
			const references = /^Reference trees scanned: ([1-9]\d*)$/m.exec(result.stdout);
			return verdict(
				{
					"forbidden-dirs exits 0": result.code === 0,
					"forbidden-dirs reports PASS": /^Forbidden directories: 0; PASS$/m.test(result.stdout),
					"reference trees were given (ENGINE_REF_DIR names an existing folder)":
						typeof process.env.ENGINE_REF_DIR === "string" && process.env.ENGINE_REF_DIR !== "" && existsSync(process.env.ENGINE_REF_DIR) && statSync(process.env.ENGINE_REF_DIR).isDirectory() && references !== null,
				},
				[result.stdout.trim(), result.stderr.trim()],
			);
		},
	},
};
