#!/usr/bin/env node
// Materialize the existing install lock from local packages, never the registry.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { execNpmSync } from "../npm-command.mjs";
import { checkNotices } from "../check-notices.mjs";
import { getPublicWorkspacePackages } from "../release-packages.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

export function validateBrand(brand) {
	if (typeof brand.version !== "string" || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(brand.version)) throw new Error("Invalid or missing brand.version");
	if (typeof brand.packageName !== "string" || !/^(?:@[a-z0-9][a-z0-9_.-]*\/)?[a-z0-9][a-z0-9_.-]*$/.test(brand.packageName) || typeof brand.command !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(brand.command)
		|| typeof brand.configDir !== "string" || !/^\.[a-z][a-z0-9-]{0,39}$/.test(brand.configDir)) throw new Error("Invalid brand");
}

export function dependencySource(repository, candidate, name, entry, installed) {
	const path = candidate.replace(/^packages\/[a-z0-9_-]+\//, "");
	packageDestination(repository, path, "");
	if (candidate !== path && !/^packages\/[a-z0-9_-]+\/node_modules\//.test(candidate)) throw new Error(`Invalid package path: ${candidate}`);
	const source = resolve(repository, candidate);
	if (!source.startsWith(`${resolve(repository)}${sep}`)) throw new Error(`Invalid package path: ${candidate}`);
	if (typeof entry.integrity !== "string" || !entry.integrity || installed.integrity !== entry.integrity) throw new Error(`${name}@${entry.version}: lock integrity mismatch or missing integrity`);
	if (installed.resolved !== entry.resolved) throw new Error(`${name}@${entry.version}: lock resolved URL mismatch`);
	if (lstatSync(source).isSymbolicLink() || realpathSync(source) !== source) throw new Error(`${name}@${entry.version}: dependency source symlink is outside its locked path`);
	return source;
}

export function packageDestination(payload, path, agentPath) {
	if (!/^(?:node_modules\/(?:@[a-z0-9][a-z0-9_.-]*\/)?[a-z0-9_-][a-z0-9_.-]*)(?:\/node_modules\/(?:@[a-z0-9][a-z0-9_.-]*\/)?[a-z0-9_-][a-z0-9_.-]*)*$/.test(path)) throw new Error(`Invalid package path: ${path}`);
	const destination = resolve(payload, path.startsWith(`${agentPath}/`) ? path.slice(agentPath.length + 1) : path);
	if (!destination.startsWith(`${resolve(payload)}${sep}`)) throw new Error(`Package path escapes payload: ${path}`);
	return destination;
}

export function copyDependency(directory, destination, name) {
	if (lstatSync(directory).isSymbolicLink() || realpathSync(directory) !== resolve(directory)) throw new Error(`Dependency source symlink: ${directory}`);
	const source = realpathSync(directory);
	const walk = (dir, boundary = source) => {
		for (const entry of readdirSync(dir)) {
			if (entry.toLowerCase() === "node_modules") continue;
			const path = join(dir, entry);
			const stat = lstatSync(path);
			if (stat.isSymbolicLink()) {
				const text = readlinkSync(path);
				const components = relative(boundary, dirname(path)).split(sep).filter(Boolean);
				for (const component of text.split(sep)) {
					if (component === "..") {
						if (!components.length) throw new Error(`Dependency symlink escapes package: ${path}`);
						components.pop();
					} else if (component && component !== ".") components.push(component);
					if (component.toLowerCase() === "node_modules") throw new Error(`Dependency symlink escapes package: ${path}`);
				}
				const target = realpathSync(path);
				const inside = relative(boundary, target);
				if (isAbsolute(text) || inside === ".." || inside.startsWith(`..${sep}`) || isAbsolute(inside) || inside.split(sep).some((part) => part.toLowerCase() === "node_modules")) throw new Error(`Dependency symlink escapes package: ${path}`);
			} else if (stat.isDirectory()) walk(path, boundary);
			else if (!stat.isFile()) throw new Error(`Dependency source must be a regular file: ${path}`);
		}
	};
	walk(source);
	// Terminal and HTML rendering supply their own colors. Some optional themes have separate licenses.
	const filter = (path) => {
		const parts = relative(source, path).split(sep);
		if (name === "highlight.js" && ["styles", "scss"].includes(parts[0])) return false;
		return !parts.some((part) => part.toLowerCase() === "node_modules");
	};
	cpSync(source, destination, { recursive: true, verbatimSymlinks: true, filter });
	walk(destination, realpathSync(destination));
}

export function copyReleaseSource(source, destination) {
	const walk = (path) => {
		const stat = lstatSync(path);
		if (stat.isDirectory()) for (const entry of readdirSync(path)) walk(join(path, entry));
		else if (!stat.isFile()) throw new Error(`Release source must be a regular file or directory without symlinks: ${path}`);
	};
	if (realpathSync(dirname(source)) !== resolve(dirname(source))) throw new Error(`Release source parent contains a symlink: ${source}`);
	walk(source);
	cpSync(source, destination, { recursive: true });
	walk(destination);
}

// npm installs a bundled dependency from this package's node_modules, including its locked transitives.
// Do not publish an incomplete tree that npm could repair with an upstream registry copy.
export function bundledDependencies(payload, dependencies) {
	for (const [name, version] of Object.entries(dependencies)) {
		const directory = packageDestination(payload, `node_modules/${name}`, "");
		const installed = JSON.parse(readFileSync(join(directory, "package.json"), "utf8"));
		if (installed.name !== name || installed.version !== version) throw new Error(`Bundled dependency mismatch: ${name}@${version}`);
	}
	return Object.keys(dependencies);
}

let temporary;
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) try {
	// The version is compiled into the build (brand.json at build time): a tarball of another version needs
	// another build, so there is no option to relabel one.
	const { values } = parseArgs({ options: { out: { type: "string" } } });
	if (!values.out) throw new Error("Usage: pack.mjs --out <dir>");
	const brand = JSON.parse(readFileSync(join(root, "brand.json"), "utf8"));
	const agentDir = join(root, "packages/coding-agent");
	for (const name of ["LICENSE", "NOTICE"]) {
		if (!existsSync(join(root, name))) throw new Error(`Required root ${name} is missing`);
	}
	if (!existsSync(join(agentDir, "dist/bundle/cli.js"))) throw new Error("Built dist/bundle/cli.js is missing; build the repository first");
	const manifest = JSON.parse(readFileSync(join(agentDir, "package.json"), "utf8"));
	const version = brand.version;
	validateBrand(brand);
	temporary = mkdtempSync(join(tmpdir(), "local-release-pack-"));
	const payload = join(temporary, "package");
	const workspaces = new Map(getPublicWorkspacePackages(join(root, "packages")).map((pkg) => [pkg.name, pkg.directory]));
	const lock = JSON.parse(readFileSync(join(agentDir, "install-lock/package-lock.json"), "utf8"));
	if (!lock.packages[`node_modules/${manifest.name}`]) throw new Error("Install lock is out of date for the coding-agent package; regenerate it before packing");
	const rootLock = JSON.parse(readFileSync(join(root, "package-lock.json"), "utf8"));
	for (const path of [...Object.keys(lock.packages), ...Object.keys(rootLock.packages)]) {
		// Root locks also contain workspace directories, which are never dependency copy sources.
		if (path && (path.startsWith("node_modules/") || Object.hasOwn(lock.packages, path))) packageDestination(payload, path, `node_modules/${manifest.name}`);
	}
	const packWorkspace = (directory, destination) => {
		const packed = JSON.parse(execNpmSync(["pack", "--ignore-scripts", "--json", "--pack-destination", temporary], {
			cwd: directory, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
		}));
		mkdirSync(destination, { recursive: true });
		execFileSync("tar", ["-xzf", join(temporary, packed[0].filename), "--strip-components=1", "-C", destination]);
		rmSync(join(temporary, packed[0].filename));
	};
	packWorkspace(agentDir, payload);
	// Render into the staged package only: the checkout keeps the upstream schema fixtures.
	const schemaTool = ["--import", join(agentDir, "src/experimental/source-resolver.ts"), join(root, "scripts/install/release-schemas.mjs")];
	execFileSync(process.execPath, [...schemaTool, "stage", payload], { cwd: root });
	const agentPath = `node_modules/${manifest.name}`;
	// Two lock entries must never land in one folder of the payload (a hoisted and a nested copy of one name in
	// different versions would be mixed there).
	const destinations = new Map();
	for (const [path, entry] of Object.entries(lock.packages)) {
		if (!path || path === agentPath) continue;
		const name = path.slice(path.lastIndexOf("node_modules/") + "node_modules/".length);
		const destination = packageDestination(payload, path, agentPath);
		if (destinations.has(destination)) throw new Error(`Two lock entries map to one folder: ${destinations.get(destination)} and ${path}`);
		destinations.set(destination, path);
		const workspace = workspaces.get(name);
		if (workspace) {
			if (!existsSync(join(workspace, "dist"))) throw new Error(`Built workspace dist is missing: ${name}`);
			packWorkspace(workspace, destination);
			continue;
		}
		const matches = Object.keys(rootLock.packages).filter((candidate) =>
			/^(?:packages\/[a-z0-9_-]+\/)?node_modules\//.test(candidate) && (candidate === `node_modules/${name}` || candidate.endsWith(`/node_modules/${name}`)) && rootLock.packages[candidate].version === entry.version);
		const source = matches.map((candidate) => dependencySource(root, candidate, name, entry, rootLock.packages[candidate])).find((candidate) => existsSync(join(candidate, "package.json")));
		if (!source) {
			if (entry.optional) continue;
			throw new Error(`Local dependency missing: ${name}@${entry.version}; network installation is disabled`);
		}
		const installed = JSON.parse(readFileSync(join(source, "package.json"), "utf8"));
		if (installed.version !== entry.version) throw new Error(`Local dependency version mismatch: ${name}`);
		copyDependency(source, destination, name);
	}
	manifest.bundleDependencies = bundledDependencies(payload, manifest.dependencies);
	manifest.name = brand.packageName;
	manifest.version = version;
	manifest.bin = { [brand.command]: "dist/bundle/cli.js" };
	// npm must use the verified dependencies already in the archive, not resolve them again.
	manifest.bundleDependencies = Object.keys(manifest.dependencies);
	manifest.piConfig = { ...manifest.piConfig, name: brand.command, configDir: brand.configDir };
	delete manifest.scripts;
	delete manifest.devDependencies;
	writeFileSync(join(payload, "package.json"), `${JSON.stringify(manifest, null, "\t")}\n`);
	for (const name of ["LICENSE", "NOTICE"]) copyReleaseSource(join(root, name), join(payload, name));
	checkNotices(payload);
	copyReleaseSource(join(agentDir, "install-lock"), join(payload, "install-lock"));
	copyReleaseSource(join(root, "examples/layers"), join(payload, "examples/layers"));
	const out = resolve(values.out);
	mkdirSync(out, { recursive: true });
	const artifact = join(out, `${brand.packageName.replace(/^@/, "").replaceAll("/", "-")}-${version}.tgz`);
	// Avoid disclosing the builder's account and extended metadata through archive headers.
	const ownership = process.platform === "darwin" ? ["--uid", "0", "--gid", "0", "--no-xattrs", "--no-acls"] : ["--owner=0", "--group=0"];
	execFileSync("tar", ["-czf", artifact, "--numeric-owner", ...ownership, "-C", temporary, "package"], {
		env: { ...process.env, COPYFILE_DISABLE: "1" },
	});
	execFileSync(process.execPath, [...schemaTool, "verify", artifact], { cwd: root, stdio: ["ignore", 2, 2] });
	console.log(artifact);
} catch (error) {
	console.error(error instanceof Error ? error.message : String(error));
	process.exitCode = 1;
} finally {
	if (temporary) rmSync(temporary, { recursive: true, force: true });
}
