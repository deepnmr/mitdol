// Managed folders stay private to their owner and an existing launcher is checked before it is replaced.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
	chmodSync,
	lstatSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	readlinkSync,
	rmSync,
	statSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installTarball, withReleaseLock, writePointer } from "../../src/layers/release/install.ts";

const brand = { command: "fixture", packageName: "fixture-engine", configDir: ".fixture" };
let dir: string;
let home: string;
let root: string;
let launcher: string;

function tarball(version: string): string {
	const source = join(dir, `source-${version}`);
	const payload = join(source, "package");
	mkdirSync(payload, { recursive: true });
	writeFileSync(
		join(payload, "package.json"),
		JSON.stringify({ name: brand.packageName, version, bin: { fixture: "cli.mjs" } }),
	);
	writeFileSync(join(payload, "cli.mjs"), `console.log(${JSON.stringify(version)});`);
	const archive = join(dir, `${version}.tgz`);
	execFileSync("tar", ["-czf", archive, "-C", source, "package"]);
	return archive;
}
const mode = (path: string) => statSync(path).mode & 0o777;

/** One hash over every entry below a folder and the folder itself: path, kind, mode, change time and content. */
function treeHash(folder: string): string {
	const hash = createHash("sha256");
	const add = (path: string) => {
		const stat = lstatSync(path);
		hash.update(`${path}\0${stat.mode}\0${stat.mtimeMs}\0${stat.ctimeMs}\0`);
		if (stat.isSymbolicLink()) hash.update(readlinkSync(path));
		else if (stat.isDirectory()) for (const name of readdirSync(path).sort()) add(join(path, name));
		else hash.update(readFileSync(path));
	};
	add(folder);
	return hash.digest("hex");
}

/** The launcher exactly as the shipped 0.1.0 wrote it. */
const launcher010 = (runtime: string) => `#!/bin/sh
root='${root}'
[ ! -L "$root/current-version" ] || exit 1
version=$(cat "$root/current-version") || exit 1
case "$version" in ''|*[!0-9A-Za-z.+-]*|.|..) exit 1 ;; esac
exec '${runtime}' "$root/releases/$version/node_modules/.bin/fixture" "$@"
`;

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "sec7x-install-"));
	home = join(dir, "home");
	mkdirSync(home);
	root = join(home, brand.configDir);
	launcher = join(root, "bin", brand.command);
});
afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
});

describe("165-2 managed folder modes", () => {
	it("165-2 creates owner-only folders whatever the umask is", async () => {
		const archive = tarball("1.0.0");
		const umask = process.umask(0);
		try {
			await installTarball(archive, home, brand);
			for (const path of [root, join(root, "staging"), join(root, "releases"), join(root, "bin")])
				expect(mode(path), path).toBe(0o700);
			withReleaseLock(root, () => expect(mode(join(root, "update.lock"))).toBe(0o700));
		} finally {
			process.umask(umask);
		}
	});
	it("165-2 removes the write bits of others from an existing root and keeps its read bits", async () => {
		mkdirSync(join(root, "bin"), { recursive: true });
		chmodSync(root, 0o777);
		chmodSync(join(root, "bin"), 0o775);
		await installTarball(tarball("1.0.0"), home, brand);
		expect(mode(root)).toBe(0o755);
		expect(mode(join(root, "bin"))).toBe(0o755);
	});
	it("165-2 leaves an existing 0755 folder exactly as it is", async () => {
		for (const name of ["releases", "staging", "bin"]) mkdirSync(join(root, name), { recursive: true });
		const folders = [root, ...["releases", "staging", "bin"].map((name) => join(root, name))];
		for (const path of folders) chmodSync(path, 0o755);
		await installTarball(tarball("1.0.0"), home, brand);
		for (const path of folders) expect(mode(path), path).toBe(0o755);
	});
	it("165-2 refuses an existing folder of another user before any change", async () => {
		for (const name of ["releases", "staging", "bin"]) mkdirSync(join(root, name), { recursive: true });
		chmodSync(root, 0o777);
		const archive = tarball("1.0.0");
		const before = treeHash(root);
		const uid = statSync(root).uid;
		const getuid = vi.spyOn(process, "getuid");
		// First the root itself belongs to someone else, then only a folder below it.
		getuid.mockReturnValue(uid + 1);
		await expect(installTarball(archive, home, brand)).rejects.toThrow(/not owned by the current user/);
		expect(treeHash(root)).toBe(before);
		getuid.mockReturnValueOnce(uid);
		await expect(installTarball(archive, home, brand)).rejects.toThrow(/not owned by the current user/);
		expect(treeHash(root)).toBe(before);
		getuid.mockReturnValue(uid + 1);
		expect(() => withReleaseLock(root, () => {})).toThrow(/not owned by the current user/);
		expect(treeHash(root)).toBe(before);
	});
});

describe("167-2 existing launcher", () => {
	it("167-2 refreshes a generated launcher that names an old runtime", async () => {
		await installTarball(tarball("1.0.0"), home, brand);
		const generated = readFileSync(launcher, "utf8");
		const stale = generated.replace(process.execPath, "/old/node");
		// The launcher of the first releases had no check for a linked pointer and no version check.
		const first = stale
			.split("\n")
			.filter((line) => !line.startsWith("[") && !line.startsWith("case"))
			.join("\n");
		for (const [index, text] of [stale, first].entries()) {
			expect(text).not.toBe(generated);
			writeFileSync(launcher, text);
			await installTarball(tarball(`1.0.${index + 1}`), home, brand);
			expect(readFileSync(launcher, "utf8")).toBe(generated);
			expect(mode(launcher) & 0o111).not.toBe(0);
		}
		expect(readdirSync(join(root, "bin"))).toEqual([brand.command]);
	});
	it("167-2 updates and rolls back over the launcher 0.1.0 wrote, also through a link to it", async () => {
		await installTarball(tarball("1.0.0"), home, brand);
		writeFileSync(launcher, launcher010(process.execPath));
		const link = join(home, ".local", "bin", brand.command);
		mkdirSync(join(home, ".local", "bin"), { recursive: true });
		symlinkSync(launcher, link);
		const versions = () => [launcher, link].map((path) => execFileSync(path, { encoding: "utf8" }).trim());
		expect(versions()).toEqual(["1.0.0", "1.0.0"]);
		await installTarball(tarball("1.0.1"), home, brand);
		expect(versions()).toEqual(["1.0.1", "1.0.1"]);
		withReleaseLock(root, () => writePointer(root, "1.0.0"));
		expect(versions()).toEqual(["1.0.0", "1.0.0"]);
		expect(readlinkSync(link)).toBe(launcher);
	});
	it("167-2 stops on a foreign launcher before any change and says what to do", async () => {
		await installTarball(tarball("1.0.0"), home, brand);
		const generated = readFileSync(launcher, "utf8");
		const target = join(dir, "elsewhere");
		writeFileSync(target, generated);
		const archive = tarball("1.0.1");
		const cases: { put: () => void; why: string }[] = [
			{
				put: () => writeFileSync(launcher, "#!/bin/sh\necho foreign\n"),
				why: "its text is not one this program writes",
			},
			{
				put: () => writeFileSync(launcher, `${generated}echo appended\n`),
				why: "its text is not one this program writes",
			},
			{ put: () => mkdirSync(launcher), why: "it is not a regular file" },
			{ put: () => symlinkSync(target, launcher), why: "it is a symbolic link" },
		];
		for (const { put, why } of cases) {
			rmSync(launcher, { recursive: true });
			put();
			const before = treeHash(root);
			const error: unknown = await installTarball(archive, home, brand).catch((reason: unknown) => reason);
			const message = error instanceof Error ? error.message : "";
			expect(treeHash(root), why).toBe(before);
			expect(message).toContain(launcher);
			expect(message).toContain(why);
			const move = message.indexOf(`mv -i '${launcher}' '${launcher}.mine'`);
			const remove = message.search(/delete it/);
			expect(move).toBeGreaterThan(-1);
			expect(message.indexOf("run the same command again")).toBeGreaterThan(move);
			expect(remove).toBeGreaterThan(move);
		}
		// The first advice works as printed.
		execFileSync("mv", ["-i", launcher, `${launcher}.mine`]);
		expect(await installTarball(archive, home, brand)).toBe("1.0.1");
		expect(execFileSync(launcher, { encoding: "utf8" }).trim()).toBe("1.0.1");
	});
});
