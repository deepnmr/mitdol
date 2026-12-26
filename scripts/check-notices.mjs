import { createHash } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const inventory = readFileSync(new URL("embedded-notices.tsv", import.meta.url), "utf8").trim().split("\n").slice(1);

// Whitespace may be reflowed, but punctuation, order and every attribution must survive.
function digest(text) {
	return createHash("sha256").update(text.trim().replace(/\s+/g, " ")).digest("hex");
}

export function checkNotices(directory) {
	const root = realpathSync(directory);
	function local(path) {
		const actual = realpathSync(resolve(root, path));
		if (!actual.startsWith(root + sep)) throw new Error("Notice outside package");
		return readFileSync(actual, "utf8").replaceAll("\r\n", "\n");
	}
	const lines = local("NOTICE").split("\n");
	const entries = new Map();
	let current;
	for (const line of lines) {
		if (/^[^\s].*?(?:@v?\d[\w.+-]*| \(version undetermined\))$/.test(line)) {
			if (entries.has(line)) throw new Error(`Duplicate notice: ${line}`);
			current = [];
			entries.set(line, current);
		} else if (current) current.push(line);
	}
	const missing = [];
	for (const row of inventory) {
		const [name, version, , kind, , location, , copyright, bodyHash, entryHash] = row.split("\t");
		const title = version === "version undetermined" ? name + " (version undetermined)" : name + "@" + version;
		const bundled = location.startsWith("NOTICE:");
		const entry = bundled ? entries.get(title)?.join("\n") : local(location.split(":")[0]);
		const misplaced = bundled && lines[Number(location.slice(7)) - 1] !== title;
		if (misplaced || !entry || digest(entry) !== entryHash) {
			missing.push(title);
			continue;
		}
		if (bundled) entries.delete(title);
		const text = bundled ? entry.split("\nLicense text follows:\n")[1] : entry;
		const body = bundled && entry.includes("\nLicense text: LICENSE") ? local("LICENSE") : text;
		const rights = JSON.parse(copyright);
		const attribution = new Set(entry.split("\n").map(line => line.trim()));
		const expected = bundled ? "License: " + kind : kind + " License";
		if (!body || digest(body) !== bodyHash || !attribution.has(expected) || !rights.length || !rights.every(line => attribution.has(line))) missing.push(title);
	}
	if (entries.size || missing.length || !inventory.length) throw new Error("Incomplete or unexpected notices: " + [...missing, ...entries.keys()].join(", "));
	return inventory.length;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
	console.log("Checked " + checkNotices(process.argv[2]) + " embedded notices");
}
