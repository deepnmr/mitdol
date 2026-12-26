// Linked credential targets are checked and tightened through their descriptors.
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { repairAuthPermissions, takeAuthPermissionWarnings } from "../../src/layers/auth-permissions.ts";

afterEach(() => {
	vi.restoreAllMocks();
	takeAuthPermissionWarnings();
});

it("repairs a real link folder and tightens exposed targets through the link", () => {
	if (process.platform === "win32") return;
	const dir = fs.mkdtempSync(join(tmpdir(), "linked-auth-"));
	try {
		const folder = join(dir, "agent");
		fs.mkdirSync(folder);
		fs.chmodSync(folder, 0o777);
		const target = join(dir, "target");
		fs.writeFileSync(target, "{}", { mode: 0o644 });
		const path = join(folder, "auth.json");
		fs.symlinkSync(target, path);
		takeAuthPermissionWarnings();
		expect(repairAuthPermissions(path)).toBeUndefined();
		expect(fs.statSync(folder).mode & 0o777).toBe(0o700);
		expect(fs.statSync(target).mode & 0o777).toBe(0o600);
		expect(takeAuthPermissionWarnings()).toEqual([
			expect.stringContaining("Rotate"),
			expect.stringContaining(`${target}: 0644 -> 0600`),
		]);
		repairAuthPermissions(path);
		expect(takeAuthPermissionWarnings()).toEqual([]);
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

it("refuses linked targets owned by another user and non-file targets", () => {
	if (process.platform === "win32") return;
	const dir = fs.mkdtempSync(join(tmpdir(), "unsafe-linked-auth-"));
	try {
		const target = join(dir, "target");
		fs.writeFileSync(target, "{}");
		const path = join(dir, "auth.json");
		fs.symlinkSync(target, path);
		const uid = process.getuid!();
		vi.spyOn(process, "getuid")
			.mockReturnValueOnce(uid)
			.mockReturnValueOnce(uid)
			.mockReturnValueOnce(uid)
			.mockReturnValue(uid + 1);
		expect(repairAuthPermissions(path)).toContain("different owner");
		vi.restoreAllMocks();
		fs.rmSync(path);
		fs.symlinkSync(dir, path);
		expect(repairAuthPermissions(path)).toContain("unexpected type");
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

it("detaches hard links before changing modes and warns even for private shared files", () => {
	if (process.platform === "win32") return;
	const dir = fs.mkdtempSync(join(tmpdir(), "hardlinked-auth-"));
	try {
		const target = join(dir, "target");
		fs.writeFileSync(target, "{}", { mode: 0o640 });
		const path = join(dir, "auth.json");
		fs.linkSync(target, path);
		takeAuthPermissionWarnings();
		expect(repairAuthPermissions(path)).toBeUndefined();
		expect(fs.statSync(target).mode & 0o777).toBe(0o600); // the old inode still holds the credentials: no group or other access
		expect(fs.statSync(path).mode & 0o777).toBe(0o600);
		expect(fs.statSync(path).nlink).toBe(1);
		expect(takeAuthPermissionWarnings()).toEqual([expect.stringContaining("Rotate")]);
		fs.rmSync(path);
		fs.chmodSync(target, 0o600);
		fs.linkSync(target, path);
		repairAuthPermissions(path);
		expect(takeAuthPermissionWarnings()).toEqual([expect.stringContaining("Rotate")]);
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
});
