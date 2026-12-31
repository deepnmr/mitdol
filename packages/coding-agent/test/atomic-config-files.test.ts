import {
	lstatSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	realpathSync,
	rmSync,
	statSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FileAuthStorageBackend } from "../src/core/auth-storage.ts";
import { FileSettingsStorage } from "../src/core/settings-manager.ts";
import { ProjectTrustStore } from "../src/core/trust-manager.ts";
import { replaceFileFs } from "../src/utils/replace-file.ts";

/** Each file with the call that saves new content to it. */
const FILES = [
	{
		name: "credentials",
		file: "store.json",
		save: (agentDir: string) =>
			new FileAuthStorageBackend(join(agentDir, "store.json")).withLock(() => ({
				result: undefined,
				next: '{"a":1}',
			})),
	},
	{
		name: "credentials, asynchronously",
		file: "store.json",
		save: (agentDir: string) =>
			new FileAuthStorageBackend(join(agentDir, "store.json")).withLockAsync(async () => ({
				result: undefined,
				next: '{"a":1}',
			})),
	},
	{
		name: "settings",
		file: "settings.json",
		save: (agentDir: string) => new FileSettingsStorage(agentDir, agentDir).withLock("global", () => '{"a":1}'),
	},
	{
		name: "trust decisions",
		file: "trust.json",
		save: (agentDir: string) => new ProjectTrustStore(agentDir).set(agentDir, true),
	},
] as const;

describe.skipIf(process.platform === "win32").each(FILES)("saving $name", ({ file, save }) => {
	let dir: string;
	let agentDir: string;

	beforeEach(() => {
		dir = realpathSync(mkdtempSync(join(tmpdir(), "atomic-config-")));
		agentDir = join(dir, "agent");
		mkdirSync(agentDir, { mode: 0o700 });
	});
	afterEach(() => {
		vi.restoreAllMocks();
		rmSync(dir, { recursive: true, force: true });
	});

	it("keeps the old content when the write is interrupted", async () => {
		const path = join(agentDir, file);
		writeFileSync(path, "{}", { mode: 0o600 });
		const write = replaceFileFs.writeFileSync;
		vi.spyOn(replaceFileFs, "writeFileSync").mockImplementation((target, data) => {
			write(target, String(data).slice(0, 3));
			throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
		});

		await expect((async () => save(agentDir))()).rejects.toThrow("ENOSPC");

		expect(readFileSync(path, "utf8")).toBe("{}");
		expect(readdirSync(agentDir)).toEqual([file]);
	});

	it("saves through a link without replacing the link, and keeps the mode", async () => {
		const target = join(dir, "dotfiles.json");
		writeFileSync(target, "{}", { mode: 0o600 });
		symlinkSync(target, join(agentDir, file));

		await save(agentDir);

		expect(lstatSync(join(agentDir, file)).isSymbolicLink()).toBe(true);
		expect(Object.values(JSON.parse(readFileSync(target, "utf8")))).toHaveLength(1);
		expect(statSync(target).mode & 0o777).toBe(0o600);
	});
});
