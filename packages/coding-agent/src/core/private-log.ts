// Diagnostic logs use the checked file descriptor, never a second path-based write.
import {
	closeSync,
	constants,
	fstatSync,
	ftruncateSync,
	lstatSync,
	mkdirSync,
	openSync,
	type Stats,
	writeFileSync,
} from "node:fs";
import { dirname } from "node:path";
import { repairAuthPermissions } from "../layers/auth-permissions.ts";

/** The log file already at the path, if any. Anything but a regular file, such as a link, is refused. */
function existingLog(path: string): Stats | undefined {
	const existing = lstatSync(path, { throwIfNoEntry: false });
	if (existing && !existing.isFile()) throw new Error("Unsafe diagnostic log file");
	return existing;
}

export function writePrivateLog(path: string, text: string): void {
	mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
	existingLog(path); // Before the repair, which would change the mode of a link's target.
	const diagnostic = repairAuthPermissions(path);
	if (diagnostic) throw new Error(diagnostic);
	const existing = existingLog(path);
	const flags =
		constants.O_WRONLY |
		constants.O_NOFOLLOW |
		constants.O_NONBLOCK |
		(existing ? 0 : constants.O_CREAT | constants.O_EXCL);
	const fd = openSync(path, flags, 0o600);
	try {
		const stat = fstatSync(fd);
		if (
			!stat.isFile() ||
			(existing !== undefined && (existing.dev !== stat.dev || existing.ino !== stat.ino)) ||
			stat.nlink !== 1 ||
			(process.platform !== "win32" && (stat.mode & 0o777) !== 0o600) ||
			(process.getuid !== undefined && stat.uid !== process.getuid())
		) {
			throw new Error("Unsafe diagnostic log file");
		}
		ftruncateSync(fd, 0);
		writeFileSync(fd, text);
	} finally {
		closeSync(fd);
	}
}
