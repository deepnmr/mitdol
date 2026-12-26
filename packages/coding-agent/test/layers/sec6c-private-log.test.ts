// Diagnostic output must not replace a symbolic link's target on Windows.
import type * as Fs from "node:fs";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { writePrivateLog } from "../../src/core/private-log.ts";

vi.mock("node:fs", async (original) => {
	const fs = await original<typeof Fs>();
	return { ...fs, constants: { ...fs.constants, O_NOFOLLOW: 0 } };
});

it("refuses an existing Windows log symlink before opening its target", () => {
	const dir = mkdtempSync(join(tmpdir(), "log-link-"));
	try {
		const target = join(dir, "target");
		writeFileSync(target, "preserve");
		const path = join(dir, "debug.log");
		symlinkSync(target, path);
		vi.spyOn(process, "platform", "get").mockReturnValue("win32");
		expect(() => writePrivateLog(path, "replace")).toThrow("Unsafe diagnostic log file");
		expect(readFileSync(target, "utf8")).toBe("preserve");
	} finally {
		vi.restoreAllMocks();
		rmSync(dir, { recursive: true, force: true });
	}
});
