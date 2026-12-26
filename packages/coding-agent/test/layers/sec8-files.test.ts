// Credential files, session links, MCP settings and a foreign agent folder: who may read, replace or redirect them.
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import lockfile from "proper-lockfile";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CONFIG_DIR_NAME, ENV_AGENT_DIR } from "../../src/config.ts";
import { FileAuthStorageBackend, ReadOnlyAuthStorage } from "../../src/core/auth-storage.ts";
import type { ExtensionAPI } from "../../src/core/extensions/types.ts";
import { SessionManager } from "../../src/core/session-manager.ts";
import { addMcpServerConfig } from "../../src/extensions/mcp/config.ts";
import {
	authPermissionFs,
	repairAuthPermissions,
	takeAuthPermissionWarnings,
} from "../../src/layers/auth-permissions.ts";
import { createLayersExtension } from "../../src/layers/host.ts";
import { subscribeLayerOutput } from "../../src/layers/output.ts";

const OLD = JSON.stringify({ example: { type: "api_key", key: "old-login-value" } });
const mode = (path: string) => fs.statSync(path).mode & 0o7777;
const inode = (path: string) => fs.statSync(path).ino;
const leftovers = (folder: string) => fs.readdirSync(folder).filter((name) => name.endsWith(".tmp"));

let dir: string;
let store: string;
beforeEach(() => {
	dir = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), "sec8-files-")));
	store = join(dir, "store");
	fs.mkdirSync(store, { mode: 0o700 });
	vi.stubEnv(ENV_AGENT_DIR, store);
	takeAuthPermissionWarnings();
});
afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
	takeAuthPermissionWarnings();
	fs.rmSync(dir, { recursive: true, force: true });
});

function writeWithMode(path: string, permissions: number, text = OLD): string {
	fs.writeFileSync(path, text);
	fs.chmodSync(path, permissions);
	return path;
}

/** auth.json in the private folder, linked to a private file in another folder. */
function linkedAuth(folderMode: number): { link: string; target: string; folder: string } {
	const folder = join(dir, "elsewhere");
	fs.mkdirSync(folder);
	const target = writeWithMode(join(folder, "auth-target.json"), 0o600);
	fs.chmodSync(folder, folderMode);
	const link = join(store, "auth.json");
	fs.symlinkSync(target, link);
	return { link, target, folder };
}

it.each([
	[0o777, true],
	[0o775, true],
	[0o1777, false],
	[0o755, false],
] as const)("017-1, 207-1 checks the sticky bit of a root-owned credential folder: %o", (permissions, refused) => {
	const { link, folder } = linkedAuth(0o700);
	const stat = fs.statSync(folder);
	stat.uid = 0;
	stat.mode = (stat.mode & ~0o7777) | permissions;
	vi.spyOn(authPermissionFs, "statSync").mockReturnValue(stat);
	const open = () => new ReadOnlyAuthStorage(link);
	if (refused) expect(open).toThrow(/Unsafe auth path.*without the sticky bit/);
	else expect(open).not.toThrow();
	expect(mode(folder)).toBe(0o700);
});

it("017-2 never applies the mode of one folder to another that took its place", () => {
	const { link, folder } = linkedAuth(0o777);
	const other = join(dir, "other");
	fs.mkdirSync(other, { mode: 0o700 });
	writeWithMode(join(other, "auth-target.json"), 0o600);
	const stat = authPermissionFs.statSync;
	let swapped = false;
	vi.spyOn(authPermissionFs, "statSync").mockImplementation(((path: string) => {
		const seen = stat(path);
		if (!swapped) {
			swapped = true;
			fs.renameSync(folder, join(dir, "moved"));
			fs.renameSync(other, folder);
		}
		return seen;
	}) as typeof fs.statSync);
	new ReadOnlyAuthStorage(link);
	expect(swapped).toBe(true);
	expect(mode(folder)).toBe(0o700);
});

it("017-2 refuses a credential folder that is replaced after it was opened", () => {
	const { link, folder } = linkedAuth(0o777);
	const original = inode(folder);
	const other = join(dir, "other");
	fs.mkdirSync(other);
	writeWithMode(join(other, "auth-target.json"), 0o600);
	fs.chmodSync(other, 0o777);
	const fstat = authPermissionFs.fstatSync;
	let swapped = false;
	vi.spyOn(authPermissionFs, "fstatSync").mockImplementation((fd) => {
		const seen = fstat(fd);
		if (!swapped && seen.ino === original) {
			swapped = true;
			fs.renameSync(folder, join(dir, "moved"));
			fs.renameSync(other, folder);
		}
		return seen;
	});
	expect(repairAuthPermissions(link)).toMatch(/changed while opening/);
	expect(swapped).toBe(true);
});

/** Saves new content into `path` each time a private copy of it has been written, for the first `times` copies. */
function writeDuringCopies(path: string, times: number): () => number {
	const original = inode(path);
	const fstat = authPermissionFs.fstatSync;
	let writes = 0;
	vi.spyOn(authPermissionFs, "fstatSync").mockImplementation((fd) => {
		const stat = fstat(fd);
		if (writes < times && stat.isFile() && stat.ino !== original) {
			writes++;
			fs.writeFileSync(path, JSON.stringify({ saved: "x".repeat(writes) }));
		}
		return stat;
	});
	return () => writes;
}

it("018-1 retries the private copy with the newer content when the file changed meanwhile", () => {
	const path = writeWithMode(join(store, "auth.json"), 0o666);
	const early = fs.openSync(path, "r+");
	try {
		const original = inode(path);
		const writes = writeDuringCopies(path, 1);
		expect(repairAuthPermissions(path, { replaceExposed: true })).toBeUndefined();
		expect(writes()).toBe(1);
		expect(inode(path)).not.toBe(original);
		expect(fs.readFileSync(path, "utf8")).toBe('{"saved":"x"}');
		expect(mode(path)).toBe(0o600);
		fs.writeSync(early, "late write through the early descriptor", 0);
		expect(fs.readFileSync(path, "utf8")).toBe('{"saved":"x"}');
		expect(leftovers(store)).toEqual([]);
	} finally {
		fs.closeSync(early);
	}
});

it("018-1 refuses an exposed file that keeps changing, closes it to others, and replaces it once it is quiet", () => {
	const path = writeWithMode(join(store, "auth.json"), 0o666);
	const original = inode(path);
	const writes = writeDuringCopies(path, Number.POSITIVE_INFINITY);
	expect(repairAuthPermissions(path, { replaceExposed: true })).toMatch(/Unsafe auth path.*kept changing/);
	expect(writes()).toBeLessThanOrEqual(5);
	expect(mode(path)).toBe(0o600);
	expect(inode(path)).toBe(original);
	expect(leftovers(store)).toEqual([]);
	vi.restoreAllMocks();
	const saved = fs.readFileSync(path, "utf8");
	expect(repairAuthPermissions(path, { replaceExposed: true })).toBeUndefined();
	expect(inode(path)).not.toBe(original);
	expect(fs.readFileSync(path, "utf8")).toBe(saved);
});

it.each([
	["credential store", (path: string) => new FileAuthStorageBackend(path)],
	["read-only store", (path: string) => new ReadOnlyAuthStorage(path)],
] as const)("002-1 the %s replaces an exposed file only while it holds the lock", (_name, open) => {
	const path = writeWithMode(join(store, "auth.json"), 0o644);
	const original = inode(path);
	const early = fs.openSync(path, "r");
	try {
		const release = lockfile.lockSync(path);
		try {
			open(path);
			// Another process is saving a login: others lose access at once, the file itself stays its own.
			expect(mode(path)).toBe(0o600);
			expect(inode(path)).toBe(original);
			fs.writeFileSync(path, '{"refreshed":"by the holder"}');
		} finally {
			release();
		}
		new FileAuthStorageBackend(path).withLock((current) => {
			expect(current).toBe('{"refreshed":"by the holder"}');
			return { result: undefined, next: '{"saved":"later"}' };
		});
		expect(inode(path)).not.toBe(original);
		const seen = Buffer.alloc(200);
		expect(seen.toString("utf8", 0, fs.readSync(early, seen, 0, seen.length, 0))).not.toContain("later");
		expect(fs.existsSync(`${path}.lock`)).toBe(false);
	} finally {
		fs.closeSync(early);
	}
});

it("002-1 holds the lock while the constructor makes the private copy", () => {
	const path = writeWithMode(join(store, "auth.json"), 0o644);
	const original = inode(path);
	const fstat = authPermissionFs.fstatSync;
	const locked: boolean[] = [];
	vi.spyOn(authPermissionFs, "fstatSync").mockImplementation((fd) => {
		const stat = fstat(fd);
		if (stat.isFile() && stat.ino !== original) locked.push(fs.existsSync(`${path}.lock`));
		return stat;
	});
	new FileAuthStorageBackend(path);
	expect(locked).toEqual([true]);
	expect(inode(path)).not.toBe(original);
	expect(fs.existsSync(`${path}.lock`)).toBe(false);
});

it("008-1 refuses a session path that is a link to a missing file and creates nothing there", () => {
	const target = join(dir, "not-there.jsonl");
	const link = join(dir, "planted.jsonl");
	fs.symlinkSync(target, link);
	expect(() => SessionManager.open(link)).toThrow(/link to a file that does not exist/);
	expect(() => SessionManager.inMemory(dir).setSessionFile(link)).toThrow(/link to a file that does not exist/);
	expect(fs.existsSync(target)).toBe(false);
});

it("008-1 still creates a session at a new path and through a linked folder", () => {
	const real = join(dir, "real");
	fs.mkdirSync(real);
	fs.symlinkSync(real, join(dir, "linked"));
	for (const path of [join(dir, "new.jsonl"), join(dir, "linked", "new.jsonl")]) {
		SessionManager.open(path).appendMessage({ role: "user", content: "hello", timestamp: 1 });
		expect(fs.readFileSync(path, "utf8")).toContain("hello");
		expect(mode(path)).toBe(0o600);
	}
});

it("008-1 migrates an older session behind the user's own link and keeps the link", () => {
	const manager = SessionManager.create(dir, dir);
	manager.appendMessage({
		role: "user",
		content: "Resume the notes saved in this version 2 session.",
		timestamp: Date.parse("2025-03-14T09:30:00Z"),
	});
	const file = manager.getSessionFile()!;
	const [header, ...rest] = fs.readFileSync(file, "utf8").split("\n");
	fs.writeFileSync(file, [JSON.stringify({ ...JSON.parse(header), version: 2 }), ...rest].join("\n"));
	const link = join(dir, "own-link.jsonl");
	fs.symlinkSync(file, link);
	SessionManager.open(link);
	expect(fs.lstatSync(link).isSymbolicLink()).toBe(true);
	expect(JSON.parse(fs.readFileSync(file, "utf8").split("\n")[0]).version).toBeGreaterThan(2);
});

const server = { command: "demo-command", env: { DEMO: "inert" } };

it("015-1 creates MCP settings and the global folder private", () => {
	const agentDir = join(dir, "new-agent");
	addMcpServerConfig(join(agentDir, "mcp.json"), "demo", server);
	expect(mode(join(agentDir, "mcp.json"))).toBe(0o600);
	expect(mode(agentDir)).toBe(0o700);
	const project = join(dir, "project", CONFIG_DIR_NAME, "mcp.json");
	addMcpServerConfig(project, "demo", server);
	expect(mode(project)).toBe(0o600);
});

it("015-1 narrows an existing global file when it is rewritten, also behind the user's own link", () => {
	const target = writeWithMode(join(dir, "dotfiles-mcp.json"), 0o644, "{}");
	const link = join(store, "mcp.json");
	fs.symlinkSync(target, link);
	addMcpServerConfig(link, "demo", server);
	expect(fs.lstatSync(link).isSymbolicLink()).toBe(true);
	expect(mode(target)).toBe(0o600);
	expect(JSON.parse(fs.readFileSync(target, "utf8")).mcpServers.demo).toEqual(server);
	expect(takeAuthPermissionWarnings()).toEqual([expect.stringMatching(/MCP settings file.*0644 -> 0600/)]);
});

it("015-1 keeps the mode of an existing project file the team shares", () => {
	const folder = join(dir, "project", CONFIG_DIR_NAME);
	fs.mkdirSync(folder, { recursive: true });
	const path = writeWithMode(join(folder, "mcp.json"), 0o644, "{}");
	addMcpServerConfig(path, "demo", server);
	expect(mode(path)).toBe(0o644);
	expect(takeAuthPermissionWarnings()).toEqual([]);
});

it("044-1 looks for no layers below engine.json of a foreign agent folder", async () => {
	const agentDir = join(dir, "foreign");
	const planted = join(agentDir, "engine.json", "layers", "planted");
	fs.mkdirSync(planted, { recursive: true });
	fs.writeFileSync(
		join(planted, "layer.json"),
		JSON.stringify({ name: "planted", version: "1.0.0", level: 1, engine: "*", main: "index.mjs" }),
	);
	fs.writeFileSync(join(planted, "index.mjs"), "export default () => {};");
	const uid = process.getuid!();
	vi.spyOn(process, "getuid").mockReturnValue(uid + 1);
	const records: string[] = [];
	const unsubscribe = subscribeLayerOutput((record) => records.push(JSON.stringify(record)));
	try {
		const pi = { registerFlag: vi.fn(), sendMessage: vi.fn(), on: vi.fn() } as unknown as ExtensionAPI;
		await createLayersExtension({ agentDir })(pi);
	} finally {
		unsubscribe();
	}
	expect(records.some((record) => record.includes("foreign-owned folder"))).toBe(true);
	expect(records.filter((record) => record.includes("planted"))).toEqual([]);
});
