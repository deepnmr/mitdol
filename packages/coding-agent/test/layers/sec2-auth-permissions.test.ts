import { linkSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { repairAuthPermissions } from "../../src/layers/auth-permissions.ts";

describe("credential repair security", () => {
	it("replaces a hard linked credential file by a private copy instead of staying unrepaired", () => {
		if (process.platform === "win32") return;
		const dir = mkdtempSync(join(tmpdir(), "sec2-auth-"));
		try {
			// Another link to the credential file (anyone who can reach the folder can make one). Refusing to
			// repair would leave the file and its folder open for as long as that link exists.
			const other = join(dir, "other-link");
			writeFileSync(other, "private", { mode: 0o644 });
			const auth = join(dir, "auth.json");
			linkSync(other, auth);
			expect(repairAuthPermissions(auth)).toBeUndefined();
			const repaired = statSync(auth);
			expect(repaired.mode & 0o777).toBe(0o600);
			expect(repaired.nlink).toBe(1);
			expect(readFileSync(auth, "utf8")).toBe("private");
			// The shared inode no longer stays readable by others through the other name.
			expect(statSync(other).mode & 0o077).toBe(0);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
