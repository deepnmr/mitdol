// A link at a diagnostic log path is refused before anything about its target is changed.
import { chmodSync, linkSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { writePrivateLog } from "../../src/core/private-log.ts";
import { takeAuthPermissionWarnings } from "../../src/layers/auth-permissions.ts";

let dir: string;
beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "secret-log-"));
	takeAuthPermissionWarnings();
});
afterEach(() => {
	takeAuthPermissionWarnings();
	rmSync(dir, { recursive: true, force: true });
});

it("072-2 refuses a link at the log path and leaves the target's mode and content", () => {
	const target = join(dir, "target.txt");
	writeFileSync(target, "untouched");
	chmodSync(target, 0o664);
	const path = join(dir, "debug.log");
	symlinkSync(target, path);
	expect(() => writePrivateLog(path, "log")).toThrow("Unsafe diagnostic log file");
	expect(statSync(target).mode & 0o777).toBe(0o664);
	expect(readFileSync(target, "utf8")).toBe("untouched");
});

it("072-2 still narrows and writes the user's own log, also when it had a second name", () => {
	const path = join(dir, "debug.log");
	writeFileSync(path, "old");
	chmodSync(path, 0o644);
	writePrivateLog(path, "new");
	expect(statSync(path).mode & 0o777).toBe(0o600);
	linkSync(path, join(dir, "second-name"));
	writePrivateLog(path, "newer");
	expect(readFileSync(path, "utf8")).toBe("newer");
	expect(readFileSync(join(dir, "second-name"), "utf8")).toBe("new");
});
