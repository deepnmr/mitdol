// Replaces a file's content so that an interrupted write leaves either the old or the new content, never a part of it.

import { randomUUID } from "node:crypto";
import {
	accessSync,
	closeSync,
	constants,
	fchmodSync,
	fchownSync,
	fstatSync,
	fsyncSync,
	lstatSync,
	openSync,
	readlinkSync,
	realpathSync,
	renameSync,
	rmSync,
	type Stats,
	writeFileSync,
} from "node:fs";
import { dirname, resolve } from "node:path";

const MAX_LINKS = 40;
const WINDOWS_RENAME_ATTEMPTS = 10;
const WINDOWS_RENAME_DELAY_MS = 20;

/** The operations that can fail between the two states of the file, replaceable in tests. */
export const replaceFileFs = { writeFileSync, renameSync };

export interface ReplaceFileOptions {
	/** Mode of a file that does not exist yet. An existing file keeps its mode. */
	mode?: number;
}

/**
 * Replaces the content of `path` with the joined `chunks`: they are written to a temporary file in the same folder,
 * which then takes the file's place. If anything fails before that, the file is untouched and the error is thrown.
 * `chunks` can be read twice: a file that is a mount point has to be written in place.
 *
 * A symbolic link at `path` is refused (ELOOP); see `replaceLinkedFile`.
 */
export function replaceFile(path: string, chunks: Iterable<string>, options: ReplaceFileOptions = {}): void {
	const existing = lstatSync(path, { throwIfNoEntry: false });
	if (existing?.isSymbolicLink()) {
		throw Object.assign(new Error(`ELOOP: refusing to replace a symbolic link: ${path}`), { code: "ELOOP", path });
	}
	// A rename needs only the folder's permission. A file made read-only is still refused, as a write to it would be.
	if (existing) accessSync(path, constants.W_OK);
	const temporary = `${path}.${randomUUID()}.tmp`;
	const fd = openSync(temporary, "wx", existing ? 0o600 : (options.mode ?? 0o666));
	try {
		try {
			for (const chunk of chunks) replaceFileFs.writeFileSync(fd, chunk);
			if (existing) keepOwnerAndMode(fd, existing);
			fsyncSync(fd);
		} finally {
			closeSync(fd);
		}
		if (!renameOver(temporary, path)) overwriteMountPoint(path, chunks);
	} finally {
		rmSync(temporary, { force: true });
	}
	syncFolder(dirname(path));
}

/** Like `replaceFile`, but a symbolic link at `path` stays and the file it leads to is replaced. */
export function replaceLinkedFile(path: string, chunks: Iterable<string>, options: ReplaceFileOptions = {}): void {
	replaceFile(followLinks(path), chunks, options);
}

/** The file a path leads to, also when the last link points to a file that does not exist yet. */
function followLinks(path: string): string {
	let current = path;
	for (let links = 0; links < MAX_LINKS; links++) {
		if (!lstatSync(current, { throwIfNoEntry: false })?.isSymbolicLink()) return current;
		// A relative target counts from the real folder of the link.
		current = resolve(realpathSync(dirname(current)), readlinkSync(current));
	}
	throw Object.assign(new Error(`ELOOP: too many symbolic links: ${path}`), { code: "ELOOP", path });
}

function keepOwnerAndMode(fd: number, existing: Stats): void {
	if (process.platform !== "win32") {
		const created = fstatSync(fd);
		if (created.uid !== existing.uid || created.gid !== existing.gid) {
			try {
				fchownSync(fd, existing.uid, existing.gid);
			} catch {
				// Only root may give a file away. The user could write the old file, so the new one is theirs.
			}
		}
	}
	fchmodSync(fd, existing.mode & 0o777);
}

/** Renames over the target. False when the target is a mount point (a single file mounted into a container). */
function renameOver(temporary: string, path: string): boolean {
	for (let attempt = 1; ; attempt++) {
		try {
			replaceFileFs.renameSync(temporary, path);
			return true;
		} catch (error) {
			const { code } = error as NodeJS.ErrnoException;
			if (process.platform !== "win32") {
				if (code === "EBUSY") return false;
				throw error;
			}
			// A virus scanner or another reader has the file open for a moment.
			const busy = code === "EPERM" || code === "EACCES" || code === "EBUSY";
			if (!busy || attempt === WINDOWS_RENAME_ATTEMPTS) throw error;
			Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, WINDOWS_RENAME_DELAY_MS);
		}
	}
}

/** A mount point cannot be replaced, only written in place. */
function overwriteMountPoint(path: string, chunks: Iterable<string>): void {
	const fd = openSync(path, constants.O_WRONLY | constants.O_TRUNC | constants.O_NOFOLLOW);
	try {
		for (const chunk of chunks) replaceFileFs.writeFileSync(fd, chunk);
		fsyncSync(fd);
	} finally {
		closeSync(fd);
	}
}

/** Makes the rename itself durable where folders can be synced. The new content is already in place either way. */
function syncFolder(folder: string): void {
	if (process.platform === "win32") return;
	try {
		const fd = openSync(folder, "r");
		try {
			fsyncSync(fd);
		} finally {
			closeSync(fd);
		}
	} catch {
		// Not every file system can sync a folder.
	}
}
