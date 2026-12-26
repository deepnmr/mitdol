import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { repairAuthPermissions, takeAuthPermissionWarnings } from "../../src/layers/auth-permissions.ts";

describe("credential exposure warnings", () => {
	it.each(["file", "folder"])("repairs exposed %s and returns a one-time rotate warning without refusal", (kind) => {
		if (process.platform === "win32") return;
		const dir = mkdtempSync(join(tmpdir(), "sec4-auth-"));
		try {
			const agent = join(dir, "agent");
			mkdirSync(agent, { mode: 0o700 });
			const file = join(agent, "auth.json");
			writeFileSync(file, "{}", { mode: 0o600 });
			chmodSync(kind === "file" ? file : agent, kind === "file" ? 0o666 : 0o777);
			takeAuthPermissionWarnings();
			expect(repairAuthPermissions(file)).toBeUndefined();
			expect(takeAuthPermissionWarnings()).toEqual([expect.stringContaining("Rotate the stored credentials")]);
			repairAuthPermissions(file);
			expect(takeAuthPermissionWarnings()).toEqual([]);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
