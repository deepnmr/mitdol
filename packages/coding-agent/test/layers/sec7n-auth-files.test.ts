// Credential and log files inside folders that other users could have changed.
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AuthStorage } from "../../src/core/auth-storage.ts";
import { writePrivateLog } from "../../src/core/private-log.ts";
import { repairAuthPermissions, takeAuthPermissionWarnings } from "../../src/layers/auth-permissions.ts";
import { redactSecrets } from "../../src/layers/secrets.ts";

let dir: string;
let folder: string;
beforeEach(() => {
	dir = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), "sec7n-auth-")));
	folder = join(dir, "agent");
	fs.mkdirSync(folder);
	fs.chmodSync(folder, 0o777);
});
afterEach(() => {
	vi.restoreAllMocks();
	takeAuthPermissionWarnings();
	fs.rmSync(dir, { recursive: true, force: true });
});
const mode = (path: string) => fs.statSync(path).mode & 0o777;

it("067-1 narrows an existing shared folder when the credential file is created in it", () => {
	const path = join(folder, "auth.json");
	AuthStorage.create(path);
	expect(mode(folder)).toBe(0o700);
	expect(mode(path)).toBe(0o600);
});

it("067-1 creates no credential file in a folder of another user", () => {
	const path = join(folder, "auth.json");
	vi.spyOn(process, "getuid").mockReturnValue(process.getuid!() + 1);
	expect(() => AuthStorage.create(path)).toThrow("different owner");
	expect(fs.readdirSync(folder)).toEqual([]);
});

it("069-1 registers the credentials of a BOM-prefixed file read through the storage", async () => {
	const path = join(folder, "auth.json");
	const key = "sec7n-bom-api-key-0123456789";
	const access = "sec7n-bom-access-0123456789";
	const refresh = "sec7n-bom-refresh-0123456789";
	const data = { plain: { type: "api_key", key }, oauth: { type: "oauth", access, refresh, expires: 1 } };
	fs.writeFileSync(path, `\uFEFF${JSON.stringify(data)}`);
	expect(await AuthStorage.create(path).read("plain")).toEqual({ type: "api_key", key });
	expect(redactSecrets([key, access, refresh].join(" "))).toBe("[redacted] [redacted] [redacted]");
});

it("072-1 narrows a shared log folder before writing", () => {
	const path = join(folder, "crash.json");
	writePrivateLog(path, "entry");
	expect(mode(folder)).toBe(0o700);
	expect(mode(path)).toBe(0o600);
	expect(fs.readFileSync(path, "utf8")).toBe("entry");
});

it("072-1 removes the write access of others from a linked log folder before writing", () => {
	const link = join(dir, "link");
	fs.symlinkSync(folder, link);
	writePrivateLog(join(link, "crash.json"), "entry");
	expect(mode(folder) & 0o022).toBe(0);
	expect(mode(join(folder, "crash.json"))).toBe(0o600);
});

it("072-1 writes no log into a folder of another user", () => {
	vi.spyOn(process, "getuid").mockReturnValue(process.getuid!() + 1);
	expect(() => writePrivateLog(join(folder, "crash.json"), "entry")).toThrow("different owner");
	expect(fs.readdirSync(folder)).toEqual([]);
});

it("072-1 does not write through a link planted at the log name", () => {
	const victim = join(dir, "victim");
	fs.writeFileSync(victim, "keep");
	fs.symlinkSync(victim, join(folder, "crash.json"));
	expect(() => writePrivateLog(join(folder, "crash.json"), "entry")).toThrow("Unsafe diagnostic log file");
	expect(fs.readFileSync(victim, "utf8")).toBe("keep");
});

it("266-1 refuses a credential link another user planted in a shared folder, leaving its target alone", () => {
	const victim = join(dir, "victim");
	fs.writeFileSync(victim, "keep");
	fs.chmodSync(victim, 0o644);
	const path = join(folder, "auth.json");
	fs.symlinkSync(victim, path);
	const uid = process.getuid!();
	// The folder is looked at twice (by path, then opened); the third look is at the link itself.
	const getuid = vi
		.spyOn(process, "getuid")
		.mockReturnValueOnce(uid)
		.mockReturnValueOnce(uid)
		.mockReturnValue(uid + 1);
	expect(repairAuthPermissions(path)).toBe(`Unsafe auth path (different owner): ${path}`);
	expect(getuid).toHaveBeenCalledTimes(3);
	expect(mode(victim)).toBe(0o644);
	expect(mode(folder)).toBe(0o700);
});
