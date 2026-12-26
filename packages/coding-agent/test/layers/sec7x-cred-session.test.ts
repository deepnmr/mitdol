// Session files and the engine's session folders stay private; folders the user chose keep their modes.
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ENV_AGENT_DIR } from "../../src/config.ts";
import { SessionManager } from "../../src/core/session-manager.ts";
import { authPermissionFs, takeAuthPermissionWarnings } from "../../src/layers/auth-permissions.ts";

const mode = (path: string) => fs.statSync(path).mode & 0o777;
const say = (manager: SessionManager, content: string) =>
	manager.appendMessage({ role: "user", content, timestamp: 1 });

let dir: string;
let shared: string;
beforeEach(() => {
	dir = fs.mkdtempSync(join(tmpdir(), "cred-session-"));
	vi.stubEnv(ENV_AGENT_DIR, join(dir, "agent"));
	shared = join(dir, "shared");
	fs.mkdirSync(shared);
	fs.chmodSync(shared, 0o775);
	takeAuthPermissionWarnings();
});
afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
	takeAuthPermissionWarnings();
	fs.rmSync(dir, { recursive: true, force: true });
});

function savedSession(permissions = 0o600): string {
	const manager = SessionManager.create(dir, shared);
	say(manager, "first");
	const file = manager.getSessionFile()!;
	fs.chmodSync(file, permissions);
	fs.chmodSync(shared, 0o775);
	return file;
}

it("074-1 rejects a file that is not a session without changing any mode", () => {
	const file = join(shared, "notes.txt");
	fs.writeFileSync(file, "shopping list\n");
	fs.chmodSync(file, 0o664);
	const link = join(dir, "link.jsonl");
	fs.symlinkSync(file, link);
	for (const path of [file, link]) {
		expect(() => SessionManager.open(path)).toThrow("is not a valid");
		expect.soft(mode(file)).toBe(0o664);
		expect.soft(mode(shared)).toBe(0o775);
	}
	expect(fs.readFileSync(file, "utf8")).toBe("shopping list\n");
	expect(takeAuthPermissionWarnings()).toEqual([]);
});

it("074-1 narrows a valid session file and leaves the folder the user keeps it in", () => {
	const file = savedSession(0o644);
	expect(SessionManager.open(file).getEntries()).toHaveLength(1);
	expect(mode(file)).toBe(0o600);
	expect(mode(shared)).toBe(0o775);
	expect(takeAuthPermissionWarnings()).toEqual([expect.stringMatching(/session file.*0644 -> 0600/)]);
});

it("074-1 resumes a session whose mode cannot be changed and says so", () => {
	const file = savedSession(0o644);
	vi.spyOn(authPermissionFs, "fchmodSync").mockImplementation(() => {
		throw new Error("read-only file system");
	});
	expect(SessionManager.open(file).getEntries()).toHaveLength(1);
	expect(takeAuthPermissionWarnings()).toEqual([expect.stringContaining("read-only file system")]);
});

it("074-1 still refuses a session file of another user and a path that is not a file", () => {
	const file = savedSession(0o644);
	const manager = SessionManager.inMemory(dir);
	expect(() => manager.setSessionFile(shared)).toThrow("unexpected type");
	const uid = process.getuid!();
	vi.spyOn(process, "getuid").mockReturnValue(uid + 1);
	expect(() => SessionManager.open(file)).toThrow("different owner");
	expect(mode(file)).toBe(0o644);
});

it("074-2 recreates a removed session file as private", () => {
	const manager = SessionManager.create(dir, shared);
	say(manager, "first");
	const file = manager.getSessionFile()!;
	fs.rmSync(file);
	say(manager, "second");
	expect(mode(file)).toBe(0o600);
	expect(fs.readFileSync(file, "utf8")).toContain("second");
});

it("074-2 does not append through a link put in place of the session file", () => {
	const manager = SessionManager.create(dir, shared);
	say(manager, "first");
	const file = manager.getSessionFile()!;
	const other = join(dir, "other.txt");
	fs.writeFileSync(other, "untouched");
	fs.rmSync(file);
	fs.symlinkSync(other, file);
	expect(() => say(manager, "second")).toThrow();
	expect(fs.readFileSync(other, "utf8")).toBe("untouched");
});

it("074-2 keeps appending to the target of a session opened through the user's own link", () => {
	const file = savedSession();
	const link = join(dir, "link.jsonl");
	fs.symlinkSync(file, link);
	const manager = SessionManager.open(link);
	say(manager, "through the link");
	expect(fs.readFileSync(file, "utf8")).toContain("through the link");
	expect(fs.lstatSync(link).isSymbolicLink()).toBe(true);
});

it("074-2 appends through the user's own link to a file that was empty when it was opened", () => {
	const file = join(shared, "empty.jsonl");
	fs.writeFileSync(file, "");
	const link = join(dir, "link.jsonl");
	fs.symlinkSync(file, link);
	say(SessionManager.open(link), "through the link");
	expect(fs.readFileSync(file, "utf8")).toContain("through the link");
	expect(mode(file)).toBe(0o600);
});

it("074-3 creates or narrows the default session folders", () => {
	const first = SessionManager.continueRecent(dir);
	const folder = first.getSessionDir();
	expect.soft(mode(folder)).toBe(0o700);
	expect.soft(mode(dirname(folder))).toBe(0o700);
	fs.chmodSync(folder, 0o755);
	fs.chmodSync(dirname(folder), 0o755);
	SessionManager.continueRecent(dir);
	expect.soft(mode(folder)).toBe(0o700);
	expect.soft(mode(dirname(folder))).toBe(0o700);
	// A plain new session never looks for older ones; its first write narrows the folders.
	fs.chmodSync(folder, 0o755);
	say(SessionManager.create(dir), "first");
	expect.soft(mode(folder)).toBe(0o700);
	expect(takeAuthPermissionWarnings()).toEqual([]);
});

it("074-3 leaves a custom session folder as the user set it", () => {
	const manager = SessionManager.continueRecent(dir, shared);
	say(manager, "first");
	SessionManager.continueRecent(dir, shared);
	expect(mode(shared)).toBe(0o775);
	expect(mode(manager.getSessionFile()!)).toBe(0o600);
});

it("075-1 forks into a narrowed default folder and leaves a custom one alone", () => {
	const source = savedSession();
	const folder = SessionManager.create(dir).getSessionDir();
	fs.mkdirSync(folder, { recursive: true });
	fs.chmodSync(folder, 0o755);
	const fork = SessionManager.forkFrom(source, dir);
	expect.soft(mode(folder)).toBe(0o700);
	expect(mode(fork.getSessionFile()!)).toBe(0o600);
	const custom = SessionManager.forkFrom(source, dir, shared);
	expect(mode(custom.getSessionFile()!)).toBe(0o600);
	expect(mode(shared)).toBe(0o775);
});
