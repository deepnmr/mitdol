import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, readlinkSync, realpathSync, statSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const names = new Set(["bunshin-ts", "bunshin-ts-relay", "omo-relay-daemon"]);
export function scanDirectories(root, tracked = []) {
	const found = new Set();
	const visited = new Set();
	const boundary = realpathSync(root);
	const prohibited = (path) => path.split(/[\\/]/).some((part) => names.has(part.toLowerCase().split("@")[0]));
	const linked = (path) => {
		let actual;
		try { actual = realpathSync(path); }
		catch (error) {
			if (!["ENOENT", "ELOOP"].includes(error.code)) throw error;
			if (prohibited(readlinkSync(path))) found.add(path);
			return false;
		}
		if (prohibited(actual)) { found.add(path); return false; }
		return (actual === boundary || actual.startsWith(`${boundary}${sep}`)) && statSync(path).isDirectory();
	};
	const walk = (dir) => {
		const actual = realpathSync(dir);
		if (prohibited(dir) || prohibited(actual)) { found.add(dir); return; }
		if (visited.has(actual)) return;
		visited.add(actual);
		for (const entry of readdirSync(dir, { withFileTypes: true })) {
			const path = join(dir, entry.name);
			if (entry.name === ".git") continue;
			if ((entry.isDirectory() || entry.isSymbolicLink()) && prohibited(path)) { found.add(path); continue; }
			if (entry.name === "node_modules") {
				// Installed packages are not walked in full, but a package (or a scoped package) with a forbidden name
				// is found by its name.
				for (const pkg of readdirSync(path, { withFileTypes: true })) {
					const names = pkg.name.startsWith("@") && pkg.isDirectory() ? readdirSync(join(path, pkg.name)).map((name) => join(pkg.name, name)) : [pkg.name];
					for (const name of names) {
						const packagePath = join(path, name);
						if (prohibited(name)) found.add(packagePath);
						else if (linked(packagePath)) {
							let metadata;
							try { metadata = JSON.parse(readFileSync(join(packagePath, "package.json"), "utf8")); }
							catch (error) { if (error.code !== "ENOENT") throw error; }
							if (typeof metadata?.name === "string" && prohibited(metadata.name)) found.add(packagePath);
							else walk(packagePath);
						}
					}
				}
				continue;
			}
			if (entry.isDirectory() || (entry.isSymbolicLink() && linked(path))) walk(path);
		}
	};
	walk(root);
	for (const path of tracked) if (!path.split("/").includes(".git") && prohibited(path.split("/").slice(0, -1).join("/"))) found.add(join(root, path));
	return [...found];
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) try {
	const root = fileURLToPath(new URL("../", import.meta.url));
	const tracked = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" }).split("\0");
	const found = scanDirectories(root, tracked);
	let references = 0;
	if (process.env.ENGINE_REF_DIR) {
		const reference = resolve(process.env.ENGINE_REF_DIR);
		if (!statSync(reference).isDirectory()) throw new Error("ENGINE_REF_DIR must name a reference directory");
		for (const entry of readdirSync(reference, { withFileTypes: true })) {
			if (!entry.isDirectory()) continue;
			const tree = join(reference, entry.name);
			if (readdirSync(tree).length > 0) references++;
		}
		if (references === 0) throw new Error("ENGINE_REF_DIR contains no reference trees");
		found.push(...scanDirectories(reference));
	}
	for (const path of found) console.log(path);
	console.log(`Reference trees scanned: ${references}`);
	console.log(`Forbidden directories: ${found.length}; ${found.length ? "FAIL" : "PASS"}`);
	process.exitCode = found.length ? 1 : 0;
} catch (error) {
	console.error(`Forbidden directories: FAIL; ${error.message}`);
	process.exitCode = 1;
}
