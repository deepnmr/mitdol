// Auth path validation never widens permissions or repairs unsafe paths.
import { chmodSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { repairAuthPermissions } from "../../src/layers/auth-permissions.ts";

let dir: string;
beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "auth-more-"));
});
afterEach(() => {
	vi.restoreAllMocks();
	rmSync(dir, { recursive: true, force: true });
});

describe("auth path validation", () => {
	it("returns before inspecting paths on Windows", () => {
		vi.spyOn(process, "platform", "get").mockReturnValue("win32");
		expect(repairAuthPermissions(join(dir, "missing", "auth.json"))).toBeUndefined();
	});
	it("accepts missing files and preserves restrictive existing modes", () => {
		expect(repairAuthPermissions(join(dir, "missing", "auth.json"))).toBeUndefined();
		const file = join(dir, "auth.json");
		writeFileSync(file, "{}");
		chmodSync(dir, 0o700);
		chmodSync(file, 0o400);
		expect(repairAuthPermissions(file)).toBeUndefined();
		expect(statSync(file).mode & 0o777).toBe(0o400);
	});
	it("rejects a directory where the auth file belongs", () => {
		const file = join(dir, "auth.json");
		mkdirSync(file);
		expect(repairAuthPermissions(file)).toContain("unexpected type");
	});
	it("propagates filesystem errors other than a missing path", () => {
		const file = join(dir, "not-a-directory");
		writeFileSync(file, "{}");
		expect(() => repairAuthPermissions(join(file, "auth.json", "nested"))).toThrow();
	});
	it("rejects an owner change between inspection and opening", () => {
		const file = join(dir, "auth.json");
		writeFileSync(file, "{}");
		const uid = process.getuid!();
		vi.spyOn(process, "getuid")
			.mockReturnValueOnce(uid)
			.mockReturnValue(uid + 1);
		// The path is refused; the opened descriptor's owner is now checked first, so that is the reason given.
		expect(repairAuthPermissions(file)).toContain("Unsafe auth path (different owner)");
	});
});
