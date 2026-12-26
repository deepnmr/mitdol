import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync, readdirSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const forbidden = new Set(["bunshin-ts", "bunshin-ts-relay", "omo-relay-daemon"]);
// Only these non-source formats are excluded by type; every exclusion is reported.
const binaryExtensions = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".bmp", ".avif", ".pdf", ".zip", ".gz", ".tgz", ".tar", ".bz2", ".xz", ".7z", ".woff", ".woff2", ".ttf", ".otf", ".eot", ".wasm", ".node", ".mp3", ".mp4", ".wav", ".ogg", ".webm", ".mov"]);
const lineEnding = /\r\n?|\n|\u2028|\u2029/;
const metadataFiles = new Set(["package-lock.json", "bun.lock", "packages/coding-agent/install-lock/package-lock.json", "packages/coding-agent/install-lock/package.json", "packages/coding-agent/src/layers/api.snapshot.json"]);

function textFile(path, bytes) {
	if (bytes.includes(0)) throw new Error(`${path}: NUL byte in text source`);
	try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
	catch { throw new Error(`${path}: text source is not valid UTF-8`); }
}

export function significant(line) {
	const text = line.trim();
	return text.length >= 40 && !/^(?:import\b.*|export\b.*\bfrom\s*['"].*)[;]?$/u.test(text)
		&& !/^[\p{P}\p{S}\s]+$/u.test(text)
		&& !/^(?:(?:\/\/|\/\*|\*)\s*)?https?:\/\/\S+(?:\s*\*\/)?$/u.test(text);
}

function sourceFile(path) {
	return !path.split(/[\\/]/).some((part) => forbidden.has(part.toLowerCase()) || ["node_modules", ".git"].includes(part));
}

function filesUnder(dir) {
	const files = [];
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		if (forbidden.has(entry.name) || ["node_modules", ".git"].includes(entry.name)) continue;
		const path = join(dir, entry.name);
		if (entry.isDirectory()) files.push(...filesUnder(path));
		else if (entry.isFile() && sourceFile(path)) files.push(path);
	}
	return files;
}

export function findOverlaps(added, senpiLines, piLines) {
	const runs = [];
	const singles = [];
	for (const { path, text } of added) {
		let pending = [];
		const flush = () => {
			if (pending.length >= 3) runs.push({ path, startLine: pending[0].line, endLine: pending.at(-1).line });
			else singles.push(...pending);
			pending = [];
		};
		const lines = text.split(lineEnding);
		for (let i = 0; i < lines.length; i++) {
			const line = lines[i].trim();
			if (!significant(line)) continue;
			if (senpiLines.has(line) && !piLines.has(line)) pending.push({ path, line: i + 1, text: line.slice(0, 100) });
			else flush();
		}
		flush();
	}
	return { runs, singles, pass: runs.length === 0 };
}

export function scan(root, senpi) {
	// Paths are file names, never pathspec magic such as ":(exclude)" that could empty the diff of a file.
	const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")));
	const git = (args) => execFileSync("git", ["--literal-pathspecs", ...args], { cwd: root, env, encoding: "utf8", maxBuffer: 128 * 1024 * 1024 });
	const pin = JSON.parse(readFileSync(join(root, "UPSTREAM.json"), "utf8")).commit;
	if (!/^[0-9a-f]{40}$/.test(pin)) throw new Error("Invalid upstream commit");
	const upstream = git(["for-each-ref", "--format=%(objectname)", "refs/remotes/upstream/main"]).trim();
	if (!upstream) throw new Error("Fetched upstream/main history is required");
	try { git(["merge-base", "--is-ancestor", pin, upstream]); }
	catch { throw new Error("Pinned commit is not part of fetched upstream/main history"); }
	if ([git(["diff", "--ignore-submodules=none", "--no-color", "--raw", "--no-renames", pin]), git(["diff", "--cached", "--ignore-submodules=none", "--no-color", "--raw", "--no-renames", pin])].some((diff) => diff.split("\n").some((row) => /^:\d+ 160000 /.test(row)))) throw new Error("Added or changed gitlinks require a separate source review");
	const piLines = new Set();
	let upstreamBinaryFiles = 0;
	const files = git(["ls-tree", "-r", "--name-only", "-z", "--end-of-options", pin]).split("\0")
		.filter((path) => path && sourceFile(path));
	for (const path of files) {
		const text = git(["show", "--end-of-options", `${pin}:${path}`]);
		if (text.includes("\0")) { upstreamBinaryFiles++; continue; }
		for (const line of text.split(lineEnding)) {
			if (significant(line)) piLines.add(line.trim());
		}
	}
	if (!existsSync(senpi) || !lstatSync(senpi).isDirectory()) throw new Error("Reference tree is missing or not a directory");
	const reference = new Set();
	let referenceLines = 0;
	let referenceNulFiles = 0;
	for (const path of filesUnder(senpi)) {
		if (binaryExtensions.has(extname(path).toLowerCase())) continue;
		const bytes = readFileSync(path);
		if (bytes.includes(0)) referenceNulFiles++;
		const text = textFile(path, Buffer.from(bytes.filter((byte) => byte !== 0)));
		for (const line of text.split(lineEnding)) {
			if (significant(line)) { reference.add(line.trim()); referenceLines++; }
		}
	}
	if (referenceLines === 0) throw new Error("Reference tree is empty: no significant source lines");
	const untracked = new Set(git(["ls-files", "--others", "--exclude-standard", "-z"]).split("\0"));
	const added = new Set([
		...git(["diff", "--no-renames", "--name-only", "--diff-filter=AMT", "-z", "--end-of-options", pin]).split("\0"),
		...git(["diff", "--cached", "--no-renames", "--name-only", "--diff-filter=AMT", "-z", "--end-of-options", pin]).split("\0"),
		...untracked,
	]);
	for (const path of untracked) if (path && existsSync(join(root, path)) && lstatSync(join(root, path)).isDirectory()) throw new Error("Untracked nested repository requires a separate source review");
	for (const path of added) if (path.split(/[\\/]/).some((part) => forbidden.has(part.toLowerCase()) || ["node_modules", ".git"].includes(part.toLowerCase()))) throw new Error(`Forbidden source directory: ${path}`);
	for (const path of added) if (path && !lstatSync(join(root, path), { throwIfNoEntry: false })) throw new Error(`Changed source is missing or unreadable: ${path}`);
	const binaries = [];
	const metadata = [];
	const sources = [...added].filter((path) => {
		if (!sourceFile(path) || !existsSync(join(root, path)) || !lstatSync(join(root, path)).isFile()) return false;
		if (binaryExtensions.has(extname(path).toLowerCase())) { binaries.push(path); return false; }
		return true;
	})
		.map((path) => {
			const attributes = git(["check-attr", "-z", "working-tree-encoding", "filter", "ident", "--", path]).split("\0");
			for (let index = 0; index + 2 < attributes.length; index += 3) {
				if (!["unspecified", "unset"].includes(attributes[index + 2])) throw new Error(`${path}: content-changing attribute ${attributes[index + 1]}=${attributes[index + 2]} requires separate source review`);
			}
			const text = textFile(path, readFileSync(join(root, path)));
			if (metadataFiles.has(path) && path !== "bun.lock") {
				JSON.parse(text);
				metadata.push(path);
				return { path, text: "" };
			}
			if (untracked.has(path)) return { path, text };
			// Comparing the whole file is required when its line terminators do not match Git's LF hunks.
			if (/[\r\u2028\u2029]/.test(text.replaceAll("\r\n", "\n"))) return { path, text };
			const diff = git(["-c", "diff.suppressBlankEmpty=false", "diff", "--no-color", "--inter-hunk-context=0", "--no-renames", "--no-textconv", "--no-ext-diff", "--text", "-U0", "--end-of-options", pin, "--", path]);
			const lines = new Set();
			let line = 0;
			let hunks = 0;
			for (const row of diff.split("\n")) {
				const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(row);
				if (hunk) { line = Number(hunk[1]); hunks++; }
				else if (line && row.startsWith("+")) lines.add(line++);
				else if (line && row.startsWith(" ")) line++;
			}
			if (diff && !hunks && !/^(?:old mode|new mode) /m.test(diff)) throw new Error(`${path}: could not parse changed-source diff hunks`);
			return { path, text: text.split(/\r?\n/).map((row, index) => lines.has(index + 1) ? row : "unchanged line is a boundary for copied runs in this file").join("\n") };
		});
	for (const path of added) {
		if (!path || !sourceFile(path) || metadata.includes(path) || binaryExtensions.has(extname(path).toLowerCase())) continue;
		for (const revision of [":", "HEAD:"]) {
			if (lstatSync(join(root, path)).isSymbolicLink()) continue;
			const names = revision === ":" ? git(["ls-files", "--", path]) : git(["ls-tree", "--name-only", "HEAD", "--", path]);
			if (!names.trim()) continue;
			let blob;
			try { blob = git(["show", "--end-of-options", `${revision}${path}`]); }
			catch (error) { if (/does not exist|exists on disk, but not in|exists in the index, but not/.test(String(error.stderr))) continue; throw error; }
			const text = textFile(`${path} (${revision})`, Buffer.from(blob));
			if (text !== readFileSync(join(root, path), "utf8")) sources.push({ path: `${path} (${revision === ":" ? "index" : "HEAD"})`, text });
		}
	}
	return { ...findOverlaps(sources, reference, piLines), referenceLines, referenceNulFiles, upstreamBinaryFiles, binaries: binaries.sort(), metadata: metadata.sort() };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	try {
		const root = fileURLToPath(new URL("../", import.meta.url));
		const option = process.argv.indexOf("--senpi");
		if (option !== -1 && !process.argv[option + 1]) throw new Error("--senpi requires a directory");
		const reference = option !== -1 ? resolve(process.argv[option + 1]) : process.env.ENGINE_REF_DIR ? join(resolve(process.env.ENGINE_REF_DIR), "senpi") : undefined;
		if (!reference) {
			console.error("Reference tree is required: use --senpi <dir> or ENGINE_REF_DIR");
			process.exit(2);
		}
		const matches = scan(root, reference);
		console.log(`reference lines read: ${matches.referenceLines}`);
		console.log(`reference files read after removing NUL bytes: ${matches.referenceNulFiles}`);
		console.log(`upstream files skipped for NUL bytes: ${matches.upstreamBinaryFiles}`);
		for (const path of matches.binaries) console.log(`binary excluded: ${path}`);
		console.log(`binary files excluded: ${matches.binaries.length}`);
		for (const path of matches.metadata) console.log(`validated JSON metadata excluded: ${path}`);
		console.log(`validated JSON metadata files excluded: ${matches.metadata.length}`);
		for (const run of matches.runs) console.log(`${run.path}:${run.startLine}-${run.endLine}`);
		if (matches.singles.length) console.log("single-line matches (review)");
		for (const match of matches.singles) console.log(`${match.path}:${match.line}: ${match.text}`);
		console.log(`runs>=3: ${matches.runs.length}; single-line matches: ${matches.singles.length}; ${matches.pass ? "PASS" : "FAIL"}`);
		process.exitCode = matches.pass ? 0 : 1;
	} catch (error) {
		console.error(`Senpi overlap: FAIL; ${error.message}`);
		process.exitCode = 1;
	}
}
