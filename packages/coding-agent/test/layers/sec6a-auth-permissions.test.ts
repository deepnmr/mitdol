// Credential folders are secured before opening or rejecting the credential file.
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import {
	authPermissionFs,
	repairAuthPermissions,
	takeAuthPermissionWarnings,
} from "../../src/layers/auth-permissions.ts";

afterEach(() => {
	vi.restoreAllMocks();
	takeAuthPermissionWarnings();
});

it("tightens a linked file through its descriptor and reports the target mode once", () => {
	const dir = fs.mkdtempSync(join(tmpdir(), "auth-linked-mode-"));
	try {
		const target = join(dir, "target.json");
		const link = join(dir, "auth.json");
		fs.writeFileSync(target, "{}");
		fs.chmodSync(target, 0o664);
		fs.symlinkSync(target, link);
		const chmod = vi.spyOn(authPermissionFs, "fchmodSync");
		expect(repairAuthPermissions(link)).toBeUndefined();
		expect(chmod).toHaveBeenCalledWith(expect.any(Number), 0o600);
		expect(fs.statSync(target).mode & 0o777).toBe(0o600);
		expect(takeAuthPermissionWarnings()).toContainEqual(expect.stringMatching(new RegExp(`${target}.*0664.*0600`)));
		fs.chmodSync(target, 0o664);
		repairAuthPermissions(link);
		expect(takeAuthPermissionWarnings()).toEqual([]);
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

it("removes only group and other write bits from a linked parent folder", () => {
	const dir = fs.mkdtempSync(join(tmpdir(), "auth-linked-folder-"));
	try {
		const target = join(dir, "target");
		const link = join(dir, "agent");
		fs.mkdirSync(target);
		fs.chmodSync(target, 0o777);
		fs.writeFileSync(join(target, "auth.json"), "{}", { mode: 0o600 });
		fs.symlinkSync(target, link);
		expect(repairAuthPermissions(join(link, "auth.json"))).toBeUndefined();
		expect(fs.statSync(target).mode & 0o777).toBe(0o755);
		expect(takeAuthPermissionWarnings()).toContainEqual(expect.stringMatching(new RegExp(`${target}.*0777.*0755`)));
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

it("refuses a linked target whose opened descriptor belongs to another user without changing it", () => {
	const dir = fs.mkdtempSync(join(tmpdir(), "auth-linked-owner-"));
	try {
		const target = join(dir, "target.json");
		const link = join(dir, "auth.json");
		fs.writeFileSync(target, "{}");
		fs.chmodSync(target, 0o644);
		fs.symlinkSync(target, link);
		const fstat = authPermissionFs.fstatSync;
		vi.spyOn(authPermissionFs, "fstatSync").mockImplementation((fd) => {
			const stat = fstat(fd);
			if (stat.isFile()) stat.uid = process.getuid!() + 1;
			return stat;
		});
		expect(repairAuthPermissions(link)).toContain("different owner");
		expect(fs.statSync(target).mode & 0o777).toBe(0o644);
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

it("warns with path and error when linked target chmod fails and keeps the path usable", () => {
	const dir = fs.mkdtempSync(join(tmpdir(), "auth-linked-failure-"));
	try {
		const target = join(dir, "target.json");
		const link = join(dir, "auth.json");
		fs.writeFileSync(target, "{}");
		fs.chmodSync(target, 0o644);
		fs.symlinkSync(target, link);
		vi.spyOn(authPermissionFs, "fchmodSync").mockImplementation(() => {
			throw new Error("read-only filesystem");
		});
		expect(repairAuthPermissions(link)).toBeUndefined();
		expect(fs.statSync(target).mode & 0o777).toBe(0o644);
		expect(takeAuthPermissionWarnings()).toContainEqual(expect.stringContaining(`${target}: read-only filesystem`));
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

it("does not change a linked folder whose opened descriptor has a different owner", () => {
	const dir = fs.mkdtempSync(join(tmpdir(), "auth-linked-folder-owner-"));
	try {
		const target = join(dir, "target");
		const link = join(dir, "agent");
		fs.mkdirSync(target);
		fs.chmodSync(target, 0o777);
		fs.symlinkSync(target, link);
		const fstat = authPermissionFs.fstatSync;
		vi.spyOn(authPermissionFs, "fstatSync").mockImplementation((fd) => {
			const stat = fstat(fd);
			stat.uid = process.getuid!() + 1;
			return stat;
		});
		const chmod = vi.spyOn(authPermissionFs, "fchmodSync");
		expect(repairAuthPermissions(join(link, "auth.json"))).toContain("different owner");
		expect(chmod).not.toHaveBeenCalled();
		expect(fs.statSync(target).mode & 0o777).toBe(0o777);
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

it("repairs a writable folder even when the credential path has an invalid type", () => {
	if (process.platform === "win32") return;
	const dir = fs.mkdtempSync(join(tmpdir(), "auth-parent-first-"));
	try {
		fs.chmodSync(dir, 0o777);
		const path = join(dir, "auth.json");
		fs.mkdirSync(path);
		expect(repairAuthPermissions(path)).toContain("unexpected type");
		expect(fs.statSync(dir).mode & 0o777).toBe(0o700);
	} finally {
		takeAuthPermissionWarnings();
		fs.rmSync(dir, { recursive: true, force: true });
	}
});
