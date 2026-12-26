// Exposed and linked credential files, exercised through the credential store that reads and rewrites them.
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AuthStorage, FileAuthStorageBackend, ReadOnlyAuthStorage } from "../../src/core/auth-storage.ts";
import {
	authPermissionFs,
	repairAuthPermissions,
	takeAuthPermissionWarnings,
} from "../../src/layers/auth-permissions.ts";

const OLD = JSON.stringify({ example: { type: "api_key", key: "old-login-value" } });
const mode = (path: string) => fs.statSync(path).mode & 0o777;
const leftovers = (folder: string) => fs.readdirSync(folder).filter((name) => name.endsWith(".tmp"));

let dir: string;
let store: string;
beforeEach(() => {
	dir = fs.mkdtempSync(join(tmpdir(), "cred-files-"));
	store = join(dir, "store");
	fs.mkdirSync(store, { mode: 0o700 });
	takeAuthPermissionWarnings();
});
afterEach(() => {
	vi.restoreAllMocks();
	takeAuthPermissionWarnings();
	fs.rmSync(dir, { recursive: true, force: true });
});

function writeWithMode(path: string, permissions: number, text = OLD): string {
	fs.writeFileSync(path, text);
	fs.chmodSync(path, permissions);
	return path;
}

/** auth.json in the private folder, linked to a file in another folder. */
function linkedAuth(permissions: number): { link: string; target: string; folder: string } {
	const folder = join(dir, "elsewhere");
	fs.mkdirSync(folder, { mode: 0o700 });
	const target = writeWithMode(join(folder, "auth-target.json"), permissions);
	const link = join(store, "auth.json");
	fs.symlinkSync(target, link);
	return { link, target, folder };
}

async function saveLogin(storage: AuthStorage): Promise<void> {
	await storage.modify("example", async () => ({ type: "api_key", key: "new-login-value" }));
}

/** Content seen through a descriptor from its start, whatever has been read before. */
function readThrough(fd: number): string {
	const buffer = Buffer.alloc(4096);
	return buffer.toString("utf8", 0, fs.readSync(fd, buffer, 0, buffer.length, 0));
}

it.each([0o644, 0o666, 0o640])(
	"085-1 hides a new login from a descriptor opened while the file was %o",
	async (open) => {
		const path = writeWithMode(join(store, "auth.json"), open);
		const early = fs.openSync(path, "r");
		try {
			const inode = fs.statSync(path).ino;
			await saveLogin(AuthStorage.create(path));
			expect(readThrough(early)).toBe(OLD);
			expect(fs.readFileSync(path, "utf8")).toContain("new-login-value");
			expect(fs.statSync(path).ino).not.toBe(inode);
			expect(mode(path)).toBe(0o600);
			expect(takeAuthPermissionWarnings()).toEqual([expect.stringContaining("Rotate the stored credentials")]);
			expect(leftovers(store)).toEqual([]);
		} finally {
			fs.closeSync(early);
		}
	},
);

it("085-1 hides a new login when the file is exposed after the store was opened", () => {
	const path = writeWithMode(join(store, "auth.json"), 0o600);
	const backend = new FileAuthStorageBackend(path);
	fs.chmodSync(path, 0o644);
	const early = fs.openSync(path, "r");
	try {
		backend.withLock(() => ({ result: undefined, next: '{"rewritten":true}' }));
		expect(readThrough(early)).toBe(OLD);
		expect(fs.readFileSync(path, "utf8")).toBe('{"rewritten":true}');
	} finally {
		fs.closeSync(early);
	}
});

it("085-1 replaces the target of a linked credential file and keeps the link and its notices", async () => {
	const { link, target, folder } = linkedAuth(0o644);
	const early = fs.openSync(target, "r");
	try {
		await saveLogin(AuthStorage.create(link));
		expect(readThrough(early)).toBe(OLD);
		expect(fs.lstatSync(link).isSymbolicLink()).toBe(true);
		expect(fs.readFileSync(target, "utf8")).toContain("new-login-value");
		expect(mode(target)).toBe(0o600);
		expect(leftovers(folder)).toEqual([]);
		expect(takeAuthPermissionWarnings()).toEqual([
			expect.stringContaining("Rotate"),
			expect.stringMatching(/auth-target\.json: 0644 -> 0600/),
		]);
	} finally {
		fs.closeSync(early);
	}
});

it("085-1 keeps a private credential file in place and still narrows one it cannot replace", () => {
	const path = writeWithMode(join(store, "auth.json"), 0o600);
	const inode = fs.statSync(path).ino;
	new FileAuthStorageBackend(path);
	expect(fs.statSync(path).ino).toBe(inode);
	fs.chmodSync(path, 0o644);
	fs.chmodSync(store, 0o500);
	try {
		new FileAuthStorageBackend(path);
		expect(mode(path)).toBe(0o600);
		expect(takeAuthPermissionWarnings()).toContainEqual(expect.stringContaining("Could not replace"));
	} finally {
		fs.chmodSync(store, 0o700);
	}
});

it("085-2 refuses a linked credential file others can write when its mode cannot be changed", () => {
	const { link, target } = linkedAuth(0o666);
	vi.spyOn(authPermissionFs, "fchmodSync").mockImplementation(() => {
		throw new Error("read-only file system");
	});
	expect(() => new ReadOnlyAuthStorage(link)).toThrow(/writable by other users.*read-only file system/);
	expect(() => AuthStorage.create(link)).toThrow("writable by other users");
	expect(fs.readFileSync(target, "utf8")).toBe(OLD);
});

it("085-2 refuses when the file system silently keeps the write bits", () => {
	const { link } = linkedAuth(0o666);
	const fstat = authPermissionFs.fstatSync;
	vi.spyOn(authPermissionFs, "fchmodSync").mockImplementation(() => {});
	vi.spyOn(authPermissionFs, "fstatSync").mockImplementation((fd) => {
		const stat = fstat(fd);
		if (stat.isFile()) stat.mode |= 0o666;
		return stat;
	});
	expect(() => new ReadOnlyAuthStorage(link)).toThrow("writable by other users");
});

it("085-2 only warns when others can read but not write the linked file", async () => {
	const { link, target, folder } = linkedAuth(0o644);
	vi.spyOn(authPermissionFs, "fchmodSync").mockImplementation(() => {
		throw new Error("read-only file system");
	});
	expect(await new ReadOnlyAuthStorage(link).read("example")).toMatchObject({ key: "old-login-value" });
	expect(mode(target)).toBe(0o644);
	expect(leftovers(folder)).toEqual([]);
	expect(takeAuthPermissionWarnings()).toContainEqual(expect.stringContaining("remains usable"));
});

it("085-2 refuses a linked folder that stays writable by others", () => {
	const folder = join(dir, "shared");
	fs.mkdirSync(folder);
	writeWithMode(join(folder, "auth.json"), 0o600);
	fs.chmodSync(folder, 0o777);
	const link = join(dir, "agent");
	fs.symlinkSync(folder, link);
	vi.spyOn(authPermissionFs, "fchmodSync").mockImplementation(() => {
		throw new Error("read-only file system");
	});
	expect(() => new ReadOnlyAuthStorage(join(link, "auth.json"))).toThrow("writable by other users");
});

it("085-3 takes write access away from the real folder of a linked credential file", () => {
	const { link, folder } = linkedAuth(0o600);
	fs.chmodSync(folder, 0o777);
	new ReadOnlyAuthStorage(link);
	expect(mode(folder)).toBe(0o755);
	expect(takeAuthPermissionWarnings()).toEqual([
		expect.stringContaining("Rotate"),
		expect.stringMatching(/elsewhere: 0777 -> 0755/),
	]);
});

it("085-3 leaves a real folder that others can only read as it is", () => {
	const { link, folder } = linkedAuth(0o600);
	fs.chmodSync(folder, 0o755);
	new ReadOnlyAuthStorage(link);
	expect(mode(folder)).toBe(0o755);
	expect(takeAuthPermissionWarnings()).toEqual([]);
});

it.each([
	["another user's writable folder", 0o777, 1, true],
	["another user's folder nobody else can write", 0o755, 1, false],
	["a system folder without the sticky bit", 0o777, "root", true],
	["a system folder with the sticky bit", 0o1777, "root", false],
] as const)("085-3 checks the owner of the real folder: %s", (_name, permissions, owner, refused) => {
	const { link, folder } = linkedAuth(0o600);
	fs.chmodSync(folder, permissions);
	const stat = fs.statSync(folder);
	stat.uid = owner === "root" ? 0 : process.getuid!() + owner;
	vi.spyOn(authPermissionFs, "statSync").mockReturnValue(stat);
	const open = () => new ReadOnlyAuthStorage(link);
	if (refused) expect(open).toThrow("Unsafe auth path");
	else expect(open).not.toThrow();
	expect(fs.statSync(folder).mode & 0o1777).toBe(permissions);
});

it("085-4 keeps a login another process saved while the private copy was being made", () => {
	const path = writeWithMode(join(store, "auth.json"), 0o600);
	fs.linkSync(path, join(store, "second-name"));
	const original = fs.statSync(path).ino;
	const fstat = authPermissionFs.fstatSync;
	let saved = false;
	vi.spyOn(authPermissionFs, "fstatSync").mockImplementation((fd) => {
		const stat = fstat(fd);
		// The first look at the copy: the credentials have been read, the copy is not in place yet.
		if (!saved && stat.isFile() && stat.ino !== original) {
			saved = true;
			fs.writeFileSync(path, '{"refreshed":"login"}');
		}
		return stat;
	});
	expect(repairAuthPermissions(path)).toBeUndefined();
	expect(saved).toBe(true);
	expect(fs.readFileSync(path, "utf8")).toBe('{"refreshed":"login"}');
	expect(leftovers(store)).toEqual([]);
	// The next use finds nobody writing and finishes the replacement with the newer content.
	expect(repairAuthPermissions(path)).toBeUndefined();
	expect(fs.statSync(path).nlink).toBe(1);
	expect(fs.readFileSync(path, "utf8")).toBe('{"refreshed":"login"}');
});

it("085-4 makes the private copy while the store holds its lock", () => {
	const path = writeWithMode(join(store, "auth.json"), 0o600);
	const backend = new FileAuthStorageBackend(path);
	fs.linkSync(path, join(store, "second-name"));
	const original = fs.statSync(path).ino;
	const fstat = authPermissionFs.fstatSync;
	const locked: boolean[] = [];
	vi.spyOn(authPermissionFs, "fstatSync").mockImplementation((fd) => {
		const stat = fstat(fd);
		if (stat.isFile() && stat.ino !== original) locked.push(fs.existsSync(`${path}.lock`));
		return stat;
	});
	backend.withLock(() => ({ result: undefined }));
	expect(fs.statSync(path).nlink).toBe(1);
	expect(locked).toEqual([true]);
});
