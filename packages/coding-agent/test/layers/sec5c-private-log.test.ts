// Windows diagnostic files do not expose POSIX mode semantics.
import { chmodSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { writePrivateLog } from "../../src/core/private-log.ts";

it("writes an existing Windows log without enforcing POSIX permission bits", () => {
	const dir = mkdtempSync(join(tmpdir(), "windows-log-"));
	try {
		vi.spyOn(process, "platform", "get").mockReturnValue("win32");
		const path = join(dir, "debug.log");
		writePrivateLog(path, "first");
		chmodSync(path, 0o666);
		writePrivateLog(path, "second");
		expect(readFileSync(path, "utf8")).toBe("second");
	} finally {
		vi.restoreAllMocks();
		rmSync(dir, { recursive: true, force: true });
	}
});
