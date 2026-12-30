// Local artifacts use the managed releases-v1 staging and current-version layout.
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
	closeSync,
	constants,
	copyFileSync,
	existsSync,
	fchmodSync,
	fstatSync,
	lstatSync,
	mkdirSync,
	mkdtempSync,
	openSync,
	readdirSync,
	readFileSync,
	readlinkSync,
	readSync,
	realpathSync,
	renameSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { crc32 } from "node:zlib";

export interface ReleaseBrand {
	command: string;
	configDir: string;
	packageName: string;
}

const versionPattern = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

function refuseLink(path: string): boolean {
	try {
		if (lstatSync(path).isSymbolicLink()) throw new Error(`Managed path is a symlink: ${path}`);
		return true;
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
		throw error;
	}
}

function regularFile(path: string): boolean {
	if (!refuseLink(path)) return false;
	if (!lstatSync(path).isFile()) throw new Error(`Expected a regular file: ${path}`);
	return true;
}

/** Stops when a managed folder exists and belongs to another user. Windows has no owner ids to compare. */
function checkFolderOwner(path: string): void {
	if (!refuseLink(path) || process.platform === "win32") return;
	if (lstatSync(path).uid !== process.getuid?.())
		throw new Error(`Managed folder is not owned by the current user: ${path}`);
}

/**
 * Creates a managed folder for its owner only. An existing one must belong to the current user and loses the
 * write bits of everyone else; its other bits stay. Windows has neither owner ids nor these bits.
 */
function privateFolder(path: string): void {
	checkFolderOwner(path);
	mkdirSync(path, { recursive: true, mode: 0o700 });
	if (process.platform === "win32") return;
	const fd = openSync(path, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
	try {
		const stat = fstatSync(fd);
		if (stat.uid !== process.getuid?.()) throw new Error(`Managed folder is not owned by the current user: ${path}`);
		if ((stat.mode & 0o022) !== 0) fchmodSync(fd, stat.mode & 0o7755);
	} finally {
		closeSync(fd);
	}
}

/** Quotes one word for a POSIX shell. */
function quote(value: string): string {
	return `'${value.replaceAll("'", "'\\''")}'`;
}

const windows = process.platform === "win32";

/** The file name of the managed command's launcher: a batch file on Windows, a shell script elsewhere. */
export function launcherName(command: string): string {
	return windows ? `${command}.cmd` : command;
}

/** The file below `node_modules/.bin` that the launcher runs. Windows gets a module that imports the entry, since links need a privilege there. */
function entryName(command: string): string {
	return windows ? `${command}.mjs` : command;
}

/** The POSIX launcher of the managed command: it runs the release that `current-version` names. */
function posixLauncherText(root: string, command: string, runtime: string): string {
	return `#!/bin/sh\nroot=${quote(root)}\n[ ! -L "$root/current-version" ] || exit 1\nversion=$(cat "$root/current-version") || exit 1\ncase "$version" in ''|*[!0-9A-Za-z.+-]*|.|..) exit 1 ;; esac\nexec ${quote(runtime)} "$root/releases/$version/node_modules/.bin/${command}" "$@"\n`;
}

/**
 * The Windows launcher. Root and runtime are embedded, so its text stays the same from one release to the next: an
 * update that writes it anew while cmd is in it changes nothing cmd would read on. cmd reads a batch file in the
 * console code page, hence the switch to UTF-8 when a path is not ASCII.
 */
function windowsLauncherText(root: string, command: string, runtime: string): string {
	for (const path of [root, runtime])
		if (/["\r\n]/.test(path)) throw new Error(`This path cannot be written into a batch file: ${path}`);
	return [
		"@echo off",
		"setlocal DisableDelayedExpansion",
		...(/[^\x00-\x7f]/.test(root + runtime) ? ["chcp 65001 >nul"] : []),
		`set "root=${root.replaceAll("%", "%%")}"`,
		'set "version="',
		'set /p version=<"%root%\\current-version"',
		"if not defined version exit /b 1",
		// Any character outside the version alphabet leaves a token, and the launcher stops.
		'for /f "eol=0 delims=0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz.+-" %%A in ("%version%") do exit /b 1',
		'if "%version%"=="." exit /b 1',
		'if "%version%"==".." exit /b 1',
		`"${runtime.replaceAll("%", "%%")}" "%root%\\releases\\%version%\\node_modules\\.bin\\${entryName(command)}" %*`,
		"exit /b %errorlevel%",
		"",
	].join("\r\n");
}

/** Every launcher shape an installer has written for `command`, for any root and runtime path. */
function isGeneratedLauncher(text: string, command: string): boolean {
	if (windows) {
		const lines = text.split("\r\n");
		const root = lines.map((line) => /^set "root=([^"]*)"$/.exec(line)?.[1]).find((found) => found !== undefined);
		const runtime = lines
			.map((line) => /^"([^"]+)" "%root%\\releases\\/.exec(line)?.[1])
			.find((found) => found !== undefined);
		if (root === undefined || runtime === undefined) return false;
		return text === windowsLauncherText(root.replaceAll("%%", "%"), command, runtime.replaceAll("%%", "%"));
	}
	const word = String.raw`'(?:[^']|'\\'')*'`;
	const pattern = posixLauncherText("@", command, "@")
		.split("\n")
		.map((line) => {
			const escaped = line.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&").replace("'@'", () => word);
			// The first releases wrote the launcher without these two checks.
			return /^(?:\[|case )/.test(line) ? `(?:${escaped}\n)?` : `${escaped}\n`;
		})
		.join("")
		.slice(0, -1);
	return new RegExp(`^${pattern}$`).test(text);
}

/** Stops unless the launcher is absent or a generated one of the current user, so nothing foreign is kept or lost. */
function checkLauncher(launcher: string, command: string): void {
	const foreign = (why: string) =>
		new Error(
			`The launcher ${launcher} was not written by this program: ${why}. The current release is unchanged.\nRename or move it:\n  ${windows ? `move "${launcher}" "${launcher}.mine"` : `mv -i ${quote(launcher)} ${quote(`${launcher}.mine`)}`}\nthen run the same command again. If you do not need the file, delete it instead.`,
		);
	const found = lstatSync(launcher, { throwIfNoEntry: false });
	if (found === undefined) return;
	if (found.isSymbolicLink()) throw foreign("it is a symbolic link");
	if (!found.isFile()) throw foreign("it is not a regular file");
	const fd = openSync(launcher, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
	try {
		const stat = fstatSync(fd);
		if (!stat.isFile()) throw foreign("it is not a regular file");
		if (process.platform !== "win32" && stat.uid !== process.getuid?.()) throw foreign("it belongs to another user");
		if (stat.size > 65536 || !isGeneratedLauncher(readFileSync(fd, "utf8"), command))
			throw foreign("its text is not one this program writes");
	} finally {
		closeSync(fd);
	}
}

/** Read a small managed pointer or lock record without following links or blocking on pipes. */
export function readReleaseMetadata(path: string): Buffer | undefined {
	if (!regularFile(path)) return undefined;
	const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
	try {
		const stat = fstatSync(fd);
		if (!stat.isFile()) throw new Error(`Expected a regular file: ${path}`);
		if (stat.size > 4096) throw new Error(`Release metadata too large: ${path}`);
		const data = Buffer.alloc(stat.size);
		if (readSync(fd, data) !== stat.size) throw new Error(`Release metadata changed: ${path}`);
		return data;
	} finally {
		closeSync(fd);
	}
}

export function readCurrent(root: string): string | undefined {
	const value = readReleaseMetadata(join(root, "current-version"))?.toString("utf8").trim();
	if (value === undefined) return undefined;
	if (!versionPattern.test(value)) throw new Error("Invalid current-version pointer");
	return value;
}

// Same-directory rename is the managed installer's atomic activation operation.
export function writePointer(root: string, version: string): void {
	writeManagedPointer(root, "current-version", `${version}\n`);
}

function writeManagedPointer(root: string, name: string, value: string | Buffer): void {
	refuseLink(root);
	regularFile(join(root, name));
	const temporary = join(root, `${name}.tmp`);
	// Runs under update.lock: a regular file left here is a write a killed update never renamed.
	if (regularFile(temporary)) rmSync(temporary);
	const fd = openSync(temporary, "wx", 0o600);
	try {
		writeFileSync(fd, value);
		refuseLink(root);
		regularFile(join(root, name));
		renameSync(temporary, join(root, name));
	} catch (error) {
		const created = fstatSync(fd);
		const remaining = lstatSync(temporary, { throwIfNoEntry: false });
		if (remaining?.dev === created.dev && remaining.ino === created.ino) rmSync(temporary, { force: true });
		throw error;
	} finally {
		closeSync(fd);
	}
}

export function releaseRoot(home: string, configDir: string): string {
	if (!isAbsolute(home)) throw new Error("Release home must be absolute");
	if (!existsSync(home)) throw new Error("Release root requires an existing home");
	if (!/^\.[A-Za-z0-9_-]+$/.test(configDir)) throw new Error("Invalid config directory");
	const root = join(resolve(home), configDir);
	try {
		if (lstatSync(root).isSymbolicLink()) throw new Error("Managed root symlink escapes home");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
	}
	// Existing symlinks must not redirect managed writes outside the chosen home.
	const parent = refuseLink(root) ? root : resolve(home);
	const base = realpathSync(resolve(home));
	const rel = relative(base, realpathSync(parent));
	if (rel.startsWith("..") || isAbsolute(rel)) throw new Error("Managed root escapes home");
	return root;
}

export function withReleaseLock<T>(root: string, action: () => T): T {
	privateFolder(root);
	const lock = join(root, "update.lock");
	try {
		mkdirSync(lock, { mode: 0o700 });
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
		let pid: number | undefined;
		let started: string | undefined;
		try {
			refuseLink(lock);
			const owner: unknown = JSON.parse(readReleaseMetadata(join(lock, "owner.json"))?.toString("utf8") ?? "null");
			if (owner && typeof owner === "object") {
				if ("pid" in owner && typeof owner.pid === "number" && Number.isSafeInteger(owner.pid) && owner.pid > 0)
					pid = owner.pid;
				if (
					"started" in owner &&
					typeof owner.started === "string" &&
					/^[A-Z][a-z]{2} [A-Z][a-z]{2} {1,2}\d{1,2} \d{2}:\d{2}:\d{2} \d{4}$/.test(owner.started)
				)
					started = owner.started;
			}
		} catch {
			/* A killed older installer may leave an empty lock. */
		}
		throw new Error(
			`Release lock exists at ${lock}. Remove exactly ${lock} only after confirming no installer is running and no process with pid ${pid ?? "unknown"} and start time ${started ?? "unknown"} is alive. If either identity cannot be checked, leave it in place.`,
		);
	}
	try {
		let started: string | undefined;
		try {
			started =
				execFileSync("/bin/ps", ["-o", "lstart=", "-p", String(process.pid)], {
					encoding: "utf8",
					env: { LC_ALL: "C" },
					timeout: 1000,
				}).trim() || undefined;
		} catch {
			/* Unknown identity is explicitly unsafe to remove automatically. */
		}
		writeFileSync(join(lock, "owner.json"), JSON.stringify({ pid: process.pid, started }), {
			mode: 0o600,
			flag: "wx",
		});
		for (const name of ["releases", "staging", "bin", "current-version", "previous-version"]) {
			const path = join(root, name);
			refuseLink(path);
		}
		return action();
	} finally {
		rmSync(lock, { recursive: true, force: true });
	}
}

/** Older smoke tests generated one Node cache namespace. Recognize its format only to discard it, never to load it. */
function checkLegacyCache(cache: string): void {
	const invalid = new Error(`Unexpected release compile cache: ${cache}`);
	function directory(path: string): string[] {
		checkFolderOwner(path);
		const stat = lstatSync(path);
		if (!stat.isDirectory() || (stat.mode & 0o7022) !== 0) throw invalid;
		return readdirSync(path);
	}
	const names = directory(cache);
	if (names.length !== 1 || !/^v\d+\.\d+\.\d+-[a-z0-9_]+-[a-f0-9]{8}(?:-\d+)?$/.test(names[0])) throw invalid;
	const namespace = join(cache, names[0]);
	const entries = directory(namespace);
	if (!entries.length) throw invalid;
	for (const name of entries) {
		if (!/^[a-f0-9]{8}$/.test(name)) throw invalid;
		const path = join(namespace, name);
		if (!regularFile(path)) throw invalid;
		const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
		try {
			const stat = fstatSync(fd);
			if (!stat.isFile() || stat.nlink !== 1 || stat.size <= 20 || stat.size > 64 * 1024 * 1024) throw invalid;
			if (stat.uid !== process.getuid?.() || (stat.mode & 0o7777) !== 0o600) throw invalid;
			// Node's five-word cache header includes the magic, bytecode length and payload checksum.
			const data = readFileSync(fd);
			if (data.readUInt32LE(0) !== 0x8adfdbb2 || data.readUInt32LE(8) !== data.length - 20) throw invalid;
			if (data.readUInt32LE(16) !== crc32(data.subarray(20))) throw invalid;
		} finally {
			closeSync(fd);
		}
	}
}

/** Only the installer-generated command link may be a link. Compare all other entries without following links. */
function verifyStoredRelease(stage: string, target: string, command: string): string | undefined {
	// On Windows the entry is a regular file and is compared as one.
	const launcher = windows ? undefined : join(stage, "node_modules", ".bin", entryName(command));
	let cache: string | undefined;
	function compare(expected: string, stored: string): void {
		const mismatch = new Error(`Stored release does not match the supplied package: ${stored}`);
		const a = lstatSync(expected);
		const b = lstatSync(stored);
		if (process.platform !== "win32" && b.uid !== process.getuid?.()) throw mismatch;
		if (expected === launcher) {
			if (!b.isSymbolicLink() || b.nlink !== 1 || readlinkSync(expected) !== readlinkSync(stored)) throw mismatch;
			return;
		}
		if (a.mode !== b.mode) throw mismatch;
		if (a.isDirectory()) {
			const names = readdirSync(expected);
			const found = new Set(readdirSync(stored));
			if (stored === target && found.delete(".compile-cache")) {
				cache = join(target, ".compile-cache");
				checkLegacyCache(cache);
			}
			if (names.length !== found.size) throw mismatch;
			for (const name of names) {
				if (!found.has(name)) throw mismatch;
				compare(join(expected, name), join(stored, name));
			}
			return;
		}
		if (!a.isFile() || b.nlink !== 1 || a.size !== b.size) throw mismatch;
		const fd = openSync(stored, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
		try {
			const opened = fstatSync(fd);
			if (opened.dev !== b.dev || opened.ino !== b.ino || !readFileSync(expected).equals(readFileSync(fd))) {
				throw mismatch;
			}
		} finally {
			closeSync(fd);
		}
	}
	compare(stage, target);
	return cache;
}

/** Install a self-contained local tarball without running a package manager or lifecycle scripts. */
export async function installTarball(
	tarball: string,
	home: string,
	brand: ReleaseBrand,
	operation: "install" | "update" = "install",
): Promise<string> {
	if (!/^[a-zA-Z0-9_-]+$/.test(brand.command) || !/^(?:@[a-z0-9_-]+\/)?[a-z0-9_.-]+$/.test(brand.packageName)) {
		throw new Error("Invalid release brand");
	}
	mkdirSync(home, { recursive: true });
	const root = releaseRoot(resolve(home), brand.configDir);
	// What would stop the installation later is found here, before the lock or any folder is touched. The same
	// checks run again under the lock, right before each folder or the launcher is used.
	for (const path of [root, ...["staging", "releases", "bin"].map((name) => join(root, name))]) checkFolderOwner(path);
	checkLauncher(join(root, "bin", launcherName(brand.command)), brand.command);
	return withReleaseLock(root, () => {
		const staging = join(root, "staging");
		refuseLink(root);
		privateFolder(staging);
		const stage = mkdtempSync(join(staging, "update-"));
		let promoted: string | undefined;
		try {
			// All tar passes must consume the same bytes even if the source path is replaced.
			const archive = join(stage, "release.tgz");
			copyFileSync(resolve(tarball), archive, constants.COPYFILE_EXCL);
			// On Windows a GNU tar found on PATH (Git) reads "C:" as a remote host; the system's bsdtar does not.
			const tar = windows ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar";
			const paths = execFileSync(tar, ["-tzf", archive], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
				.trim()
				.split(/\r?\n/);
			if (
				paths.some((path) => !path.startsWith("package/") || path.split("/").includes("..") || path.includes("\\"))
			) {
				throw new Error("Tarball paths must stay inside package/");
			}
			const listing = execFileSync(tar, ["-tvzf", archive], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
			if (
				listing
					.trim()
					.split(/\r?\n/)
					.some((line) => !["-", "d"].includes(line[0]))
			) {
				throw new Error("Tarball links and special files are not supported");
			}
			// Both GNU tar and bsdtar accept these long options; root must not restore archive ownership or modes.
			execFileSync(tar, ["-xzf", archive, "--no-same-owner", "--no-same-permissions", "-C", stage], {
				stdio: "pipe",
			});
			rmSync(archive);
			const payload = join(stage, "package");
			const manifest = JSON.parse(readFileSync(join(payload, "package.json"), "utf8")) as {
				name?: string;
				version?: string;
				bin?: Record<string, string>;
				dependencies?: Record<string, string>;
			};
			if (manifest.name !== brand.packageName || !manifest.version || !versionPattern.test(manifest.version)) {
				throw new Error("Tarball package name or version is invalid");
			}
			const bin = manifest.bin?.[brand.command];
			if (!bin || isAbsolute(bin) || bin.split(/[\\/]/).includes("..")) throw new Error("Invalid release bin");
			for (const name of Object.keys(manifest.dependencies ?? {})) {
				if (!existsSync(join(payload, "node_modules", name, "package.json"))) {
					throw new Error(`Missing bundled dependency ${name}; network installation is disabled`);
				}
			}
			const version = manifest.version;
			const releases = join(root, "releases");
			const target = join(releases, version);
			refuseLink(releases);
			const reuse = refuseLink(target);
			const previous = readCurrent(root);
			if (reuse && (operation !== "update" || !previous || previous === version)) {
				throw new Error(`Release ${version} already exists`);
			}
			const modules = join(stage, "node_modules");
			const installed = join(modules, brand.packageName);
			mkdirSync(dirname(installed), { recursive: true });
			renameSync(payload, installed);
			mkdirSync(join(modules, ".bin"), { recursive: true });
			const entry = relative(join(modules, ".bin"), join(installed, bin));
			if (windows)
				writeFileSync(
					join(modules, ".bin", entryName(brand.command)),
					`import ${JSON.stringify(entry.replaceAll("\\", "/"))};\n`,
					{ flag: "wx" },
				);
			else symlinkSync(entry, join(modules, ".bin", entryName(brand.command)));
			if (reuse) verifyStoredRelease(stage, target, brand.command);
			const result = execFileSync(process.execPath, [join(installed, bin), "--version"], {
				cwd: stage,
				encoding: "utf8",
				timeout: 30_000,
				// Cache keys depend on the random staging path and do not belong to the release.
				// os.homedir() reads USERPROFILE on Windows and HOME elsewhere.
				env: {
					...process.env,
					HOME: resolve(home),
					...(windows ? { USERPROFILE: resolve(home) } : {}),
					NODE_DISABLE_COMPILE_CACHE: "1",
				},
			}).trim();
			if (result !== version) throw new Error(`Release smoke test returned ${result}; expected ${version}`);
			refuseLink(root);
			privateFolder(releases);
			const binDir = join(root, "bin");
			privateFolder(binDir);
			const launcher = join(binDir, launcherName(brand.command));
			checkLauncher(launcher, brand.command);
			if (reuse) {
				// Recheck after running the staged code. A reused release is never ours to remove on failure.
				const cache = verifyStoredRelease(stage, target, brand.command);
				if (cache) rmSync(cache, { recursive: true });
			} else {
				if (refuseLink(target)) throw new Error(`Release ${version} already exists`);
				renameSync(stage, target);
				promoted = target;
			}
			const temporary = join(binDir, `.launcher-${randomUUID()}`);
			try {
				const text = windows
					? windowsLauncherText(root, brand.command, process.execPath)
					: posixLauncherText(root, brand.command, process.execPath);
				writeFileSync(temporary, text, { mode: 0o755, flag: "wx" });
				renameSync(temporary, launcher);
			} finally {
				rmSync(temporary, { force: true });
			}
			const history = join(root, "previous-version");
			const oldHistory = readReleaseMetadata(history);
			try {
				if (previous) writeManagedPointer(root, "previous-version", `${previous}\n`);
				writePointer(root, version);
			} catch (error) {
				if (oldHistory) writeManagedPointer(root, "previous-version", oldHistory);
				else rmSync(history, { force: true });
				throw error;
			}
			promoted = undefined;
			return version;
		} finally {
			rmSync(stage, { recursive: true, force: true });
			if (promoted) rmSync(promoted, { recursive: true, force: true });
		}
	});
}
