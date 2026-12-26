import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { releaseRoot, withReleaseLock } from "../../src/layers/release/install.ts";

describe("managed installation path security", () => {
	it("rejects dangling symlinks in managed paths", () => {
		const root = mkdtempSync(join(tmpdir(), "sec2-install-"));
		try {
			symlinkSync(join(root, "missing"), join(root, "previous-version"));
			expect(() => withReleaseLock(root, () => {})).toThrow(/symlink/i);
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});
	it("rejects a dangling managed root symlink", () => {
		const home = mkdtempSync(join(tmpdir(), "sec2-install-"));
		try {
			symlinkSync(join(home, "missing"), join(home, ".test-engine"));
			expect(() => releaseRoot(home, ".test-engine")).toThrow(/symlink/i);
		} finally {
			rmSync(home, { recursive: true, force: true });
		}
	});
});
