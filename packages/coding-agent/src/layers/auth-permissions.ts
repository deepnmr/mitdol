// Repair existing POSIX auth permissions without widening restrictive modes.
import { randomUUID } from "node:crypto";
import {
	closeSync,
	constants,
	fchmodSync,
	fstatSync,
	lstatSync,
	openSync,
	readSync,
	realpathSync,
	renameSync,
	rmSync,
	type Stats,
	statSync,
	writeFileSync,
} from "node:fs";
import { dirname } from "node:path";
import { messageOf } from "./diagnostics.ts";

const warnings = new Map<string, string>();
const linkedWarnings = new Set<string>();
const linkedNotices = new Set<string>();

/** Files others could open, by device and inode, whose private copy is still to be made although the mode is narrow now. */
const awaitingReplacement = new Set<string>();
const fileKey = ({ dev, ino }: Stats): string => `${dev}:${ino}`;

/** Mode operations kept together so permission failures can be tested without changing real ownership. */
export const authPermissionFs = { fstatSync, fchmodSync, statSync };

/** Returns exposure warnings once; they advise rotation and never refuse access to repaired credentials. */
export function takeAuthPermissionWarnings(): string[] {
	const result = [...warnings.values()];
	warnings.clear();
	return result;
}

const octal = (mode: number): string => `0${mode.toString(8).padStart(3, "0")}`;

function warnExposed(authPath: string, linked: boolean): void {
	if (linked && linkedWarnings.has(authPath)) return;
	warnings.set(
		authPath,
		`Credential permissions were checked for ${authPath}. Other users may already have opened or altered these credentials; chmod does not revoke open descriptors. Rotate the stored credentials and log in again.`,
	);
	if (linked) linkedWarnings.add(authPath);
}

function noticeTightened(target: string, previous: number, next: number): void {
	if (linkedNotices.has(target)) return;
	linkedNotices.add(target);
	warnings.set(
		`mode:${target}`,
		`Credential target permissions tightened for ${target}: ${octal(previous)} -> ${octal(next)}.`,
	);
}

/**
 * Changes the mode of a linked file or folder through its descriptor. A mode that cannot be changed is a warning
 * while others can only read; the result is a refusal reason when others can still write.
 */
function tightenLinked(fd: number, target: string, previous: number, next: number): string | undefined {
	if (previous === next) return;
	let failure: string | undefined;
	try {
		authPermissionFs.fchmodSync(fd, next);
	} catch (error) {
		failure = messageOf(error);
	}
	const remaining = authPermissionFs.fstatSync(fd).mode & 0o7777 & previous & ~next;
	if (failure === undefined && remaining === 0) {
		noticeTightened(target, previous, next);
		return;
	}
	failure ??= "the file system kept the old mode";
	if ((remaining & 0o022) !== 0) {
		return `Unsafe auth path (writable by other users, and its permissions could not be tightened: ${failure}): ${target}`;
	}
	warnings.set(
		`chmod:${target}`,
		`Could not tighten credential target permissions for ${target}: ${failure}. The credential path remains usable; its permissions may still expose credentials.`,
	);
}

/** Applies the linked-folder rule to the real folder of a linked credential file. Returns why it must not be used. */
function tightenTargetFolder(authPath: string): string | undefined {
	const folder = dirname(realpathSync.native(authPath));
	const { uid, mode } = authPermissionFs.statSync(folder);
	if ((mode & 0o022) === 0) return;
	if (uid === 0) {
		// With the sticky bit (as in /tmp) only the owner of a file can rename or replace it.
		if ((mode & 0o1000) !== 0) return;
		return `Unsafe auth path (system folder writable by others without the sticky bit): ${folder}`;
	}
	if (uid !== process.getuid!()) return `Unsafe auth path (folder of another user, writable by others): ${folder}`;
	const fd = openSync(folder, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_DIRECTORY);
	try {
		// Another folder may have taken the path since: judge the opened one, and only while the path still names it.
		const opened = authPermissionFs.fstatSync(fd);
		const current = authPermissionFs.statSync(folder);
		if (opened.uid !== process.getuid!() || opened.dev !== current.dev || opened.ino !== current.ino) {
			return `Unsafe auth path (changed while opening): ${folder}`;
		}
		if ((opened.mode & 0o022) === 0) return;
		warnExposed(authPath, true);
		return tightenLinked(fd, folder, opened.mode & 0o7777, opened.mode & 0o7777 & ~0o022);
	} finally {
		closeSync(fd);
	}
}

/**
 * Puts a private copy of an opened file in its place, so descriptors opened earlier only reach the old file. Returns
 * false, leaving the path as it is, when somebody changed or replaced it in the meantime: their content is newer.
 */
function replaceWithPrivateCopy(fd: number, path: string, opened: Stats): boolean {
	const temporary = `${path}.${randomUUID()}.tmp`;
	const copy = openSync(temporary, "wx", 0o600);
	try {
		try {
			// Read by position: a retry reads the same descriptor again. A file that shrank meanwhile fails the check below.
			const content = Buffer.alloc(opened.size);
			for (let count = 0; count < content.length; ) {
				const read = readSync(fd, content, count, content.length - count, count);
				if (read === 0) break;
				count += read;
			}
			writeFileSync(copy, content);
			authPermissionFs.fchmodSync(copy, 0o600);
			if ((authPermissionFs.fstatSync(copy).mode & 0o077) !== 0) {
				throw new Error("the file system does not keep private permissions");
			}
		} finally {
			closeSync(copy);
		}
		const current = lstatSync(path);
		if ((["dev", "ino", "size", "mtimeMs", "ctimeMs"] as const).some((field) => current[field] !== opened[field])) {
			return false;
		}
		renameSync(temporary, path);
		return true;
	} finally {
		rmSync(temporary, { force: true });
	}
}

const REPLACE_ATTEMPTS = 3;

/**
 * Replaces the file by a private copy, a bounded number of times while somebody else writes it. After the first
 * collision nobody else can open the file any more. "moved" means the path names another file by now, which has to be
 * checked from the start; "busy" that every attempt met a newer write.
 */
function replaceWhenQuiet(fd: number, path: string, opened: Stats): "replaced" | "moved" | "busy" {
	let seen = opened;
	for (let attempt = 0; attempt < REPLACE_ATTEMPTS; attempt++) {
		if (replaceWithPrivateCopy(fd, path, seen)) return "replaced";
		fchmodSync(fd, seen.mode & 0o700);
		seen = authPermissionFs.fstatSync(fd);
		if (fileKey(lstatSync(path)) !== fileKey(seen)) return "moved";
	}
	return "busy";
}

/** True when the file still has to be replaced by a private copy (see `deferReplacement`). */
export function awaitsReplacement(authPath: string): boolean {
	if (awaitingReplacement.size === 0) return false;
	const stat = statSync(authPath, { throwIfNoEntry: false });
	return stat !== undefined && awaitingReplacement.has(fileKey(stat));
}

/**
 * Narrows the credential file to 0600 and its folder to 0700 when they are the user's own regular file and
 * folder. Returns why the path must not be used (another owner, not a file, changed while it was opened, a link
 * to a place others can write, a file others keep writing), or undefined when it may be used. With `replaceExposed`, a
 * file others could open is also replaced by a private copy, so that what is written later cannot be read through a
 * descriptor opened earlier. `deferReplacement` only narrows and remembers the file for a later call that holds the lock.
 */
export function repairAuthPermissions(
	authPath: string,
	options: { replaceExposed?: boolean; deferReplacement?: boolean } = {},
): string | undefined {
	return repair(authPath, options, REPLACE_ATTEMPTS);
}

function repair(
	authPath: string,
	options: { replaceExposed?: boolean; deferReplacement?: boolean },
	attempts: number,
): string | undefined {
	if (process.platform === "win32") return;
	const paths = [
		[dirname(authPath), 0o700],
		[authPath, 0o600],
	] as const;
	const descriptors: number[] = [];
	let linkedParent = false;
	try {
		for (const [path, mode] of paths) {
			let stat: Stats;
			try {
				stat = lstatSync(path);
			} catch (error) {
				if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
				throw error;
			}
			if (stat.uid !== process.getuid!()) return `Unsafe auth path (different owner): ${path}`;
			const symlink = stat.isSymbolicLink();
			const linked: boolean = linkedParent || symlink;
			if (!symlink && (mode === 0o700 ? !stat.isDirectory() : !stat.isFile()))
				return `Unsafe auth path (unexpected type): ${path}`;
			const unsafeFolder = symlink && mode === 0o600 ? tightenTargetFolder(path) : undefined;
			if (unsafeFolder) return unsafeFolder;
			const fd = openSync(path, constants.O_RDONLY | (symlink ? 0 : constants.O_NOFOLLOW) | constants.O_NONBLOCK);
			descriptors.push(fd);
			const opened = authPermissionFs.fstatSync(fd);
			if (opened.uid !== process.getuid!()) return `Unsafe auth path (different owner): ${path}`;
			if (mode === 0o700 ? !opened.isDirectory() : !opened.isFile())
				return `Unsafe auth path (unexpected type): ${path}`;
			if (!symlink && (opened.ino !== stat.ino || opened.dev !== stat.dev)) {
				return `Unsafe auth path (changed while opening): ${path}`;
			}
			if (mode === 0o700) linkedParent = linked;
			// Close directory access before inspecting its child: otherwise another user can replace the
			// credential path while this process is still checking the old file descriptor.
			const previous = opened.mode & (linked ? 0o7777 : 0o777);
			const shared = mode === 0o600 && opened.nlink !== 1;
			const exposed = mode === 0o600 ? (previous & 0o077) !== 0 : (previous & 0o022) !== 0;
			if (exposed || shared) warnExposed(authPath, linked);
			const target = linked ? realpathSync.native(path) : path;
			const key = fileKey(opened);
			const wasExposed = mode === 0o600 && (exposed || awaitingReplacement.has(key));
			const replace = mode === 0o600 && ((wasExposed && options.replaceExposed) || (shared && !linked));
			if (replace && options.deferReplacement) awaitingReplacement.add(key);
			else if (replace) {
				try {
					const outcome = replaceWhenQuiet(fd, target, opened);
					if (outcome === "moved" && attempts > 1) return repair(authPath, options, attempts - 1);
					if (outcome !== "replaced") {
						// A second name of a file nobody else could open is only the user's own: it is checked at the next use.
						if (!wasExposed) continue;
						awaitingReplacement.add(key);
						return `Unsafe auth path (kept changing while it was made private; try again): ${target}`;
					}
					awaitingReplacement.delete(key);
					// The old inode may keep another name, and it still holds the old credentials. It is the user's own
					// file (owner checked above): group and other access is taken away from it, nothing is added.
					if (exposed) fchmodSync(fd, previous & 0o700);
					if (linked && exposed) noticeTightened(target, previous, 0o600);
					continue;
				} catch (error) {
					awaitingReplacement.delete(key);
					if (shared && !linked) throw error;
					warnings.set(
						`replace:${target}`,
						`Could not replace the exposed credential file ${target}: ${messageOf(error)}. A user who opened it earlier may still read credentials saved later.`,
					);
				}
			}
			if (linked) {
				const refusal = tightenLinked(fd, target, previous, mode === 0o700 ? previous & ~0o022 : 0o600);
				if (refusal) return refusal;
			} else if ((previous & ~mode) !== 0) {
				fchmodSync(fd, mode);
			}
		}
	} finally {
		for (const fd of descriptors) closeSync(fd);
	}
}

/** Returns why a session path must not be used: a link or file of another user, or something that is not a file. */
export function sessionFileRefusal(path: string): string | undefined {
	if (process.platform === "win32") return;
	const target = statSync(path);
	if (lstatSync(path).uid !== process.getuid!() || target.uid !== process.getuid!()) {
		return `Unsafe session file (different owner): ${path}`;
	}
	if (!target.isFile()) return `Unsafe session file (unexpected type): ${path}`;
}

/** Takes group and other access away from the user's own session file or folder; a mode that stays is a warning. */
function narrowOwn(path: string, bits: number, kind: string, announce: boolean): void {
	if (process.platform === "win32") return;
	try {
		const fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK);
		try {
			const { mode, uid } = authPermissionFs.fstatSync(fd);
			const previous = mode & 0o7777;
			if ((previous & bits) === 0 || uid !== process.getuid!()) return;
			authPermissionFs.fchmodSync(fd, previous & ~bits);
			if ((authPermissionFs.fstatSync(fd).mode & bits) !== 0) throw new Error("the file system kept the old mode");
			if (!announce) return;
			warnings.set(
				`session:${path}`,
				`Permissions of the ${kind} were narrowed for ${path}: ${octal(previous)} -> ${octal(previous & ~bits)}. Other users may already have opened it.`,
			);
		} finally {
			closeSync(fd);
		}
	} catch (error) {
		warnings.set(`session:${path}`, `Could not narrow the permissions of the ${kind} ${path}: ${messageOf(error)}.`);
	}
}

/** Makes a file that was recognized as a session private. The folder it is in keeps its mode. */
export function narrowSessionFile(path: string): void {
	narrowOwn(path, 0o077, "session file", true);
}

/** Makes a user-wide settings file that can hold keys private. */
export function narrowSettingsFile(path: string): void {
	narrowOwn(path, 0o077, "MCP settings file", true);
}

/** Makes one of the engine's own session folders private. A folder the user linked elsewhere only loses write access. */
export function narrowSessionFolder(path: string): void {
	narrowOwn(path, lstatSync(path).isSymbolicLink() ? 0o022 : 0o077, "session folder", false);
}
