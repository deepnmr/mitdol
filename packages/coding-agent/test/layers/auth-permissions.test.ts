// Auth storage repairs permissions when opened.
import { chmodSync, mkdtempSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { AuthStorage, ReadOnlyAuthStorage } from "../../src/core/auth-storage.ts";
import { repairAuthPermissions, takeAuthPermissionWarnings } from "../../src/layers/auth-permissions.ts";

describe("auth permissions", () => {
	it("does not repair paths owned by another user", () => {
		const dir = mkdtempSync(join(tmpdir(), "auth-owner."));
		const uid = process.getuid!();
		const getuid = vi.spyOn(process, "getuid").mockReturnValue(uid + 1);
		try {
			const path = join(dir, "auth.json");
			writeFileSync(path, "{}");
			chmodSync(path, 0o644);
			expect(repairAuthPermissions(path)).toContain("different owner");
			expect(statSync(path).mode & 0o777).toBe(0o644);
		} finally {
			getuid.mockRestore();
			rmSync(dir, { recursive: true, force: true });
		}
	});
	it("lets linked credentials be used and tightens their target file permissions", () => {
		const dir = mkdtempSync(join(tmpdir(), "auth-links."));
		try {
			const target = join(dir, "target.json");
			writeFileSync(target, "{}");
			chmodSync(target, 0o644);
			const link = join(dir, "auth.json");
			symlinkSync(target, link);
			// Linked credentials remain supported, but a deliberately shared file becomes owner-only.
			expect(repairAuthPermissions(link)).toBeUndefined();
			expect(
				takeAuthPermissionWarnings().some((warning) => warning.includes(link) && warning.includes("Rotate")),
			).toBe(true);
			expect(statSync(target).mode & 0o777).toBe(0o600);
			const linkedDir = join(dir, "linked");
			symlinkSync(dir, linkedDir);
			chmodSync(target, 0o644);
			expect(repairAuthPermissions(join(linkedDir, "target.json"))).toBeUndefined();
			expect(
				takeAuthPermissionWarnings().some((warning) => warning.includes(linkedDir) && warning.includes("Rotate")),
			).toBe(true);
			expect(statSync(target).mode & 0o777).toBe(0o600);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
	it("repairs existing file and directory permissions", () => {
		if (process.platform === "win32") return;
		const dir = mkdtempSync(join(tmpdir(), "u13-permissions."));
		try {
			const path = join(dir, "auth.json");
			writeFileSync(path, "{}");
			for (const open of [() => AuthStorage.create(path), () => new ReadOnlyAuthStorage(path)]) {
				chmodSync(path, 0o644);
				chmodSync(dir, 0o755);
				open();
				expect(statSync(path).mode & 0o777).toBe(0o600);
				expect(statSync(dir).mode & 0o777).toBe(0o700);
			}
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
	it("creates new auth files and directories with owner-only modes", () => {
		if (process.platform === "win32") return;
		const dir = mkdtempSync(join(tmpdir(), "u13-create."));
		try {
			const path = join(dir, "agent", "auth.json");
			AuthStorage.create(path);
			expect(statSync(path).mode & 0o777).toBe(0o600);
			expect(statSync(join(dir, "agent")).mode & 0o777).toBe(0o700);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
