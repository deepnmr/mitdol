// Log writes must not follow a link installed after the permission check.
import { existsSync, lstatSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { recordCrash } from "../../src/core/crash-log.ts";

const race = vi.hoisted(() => ({ run: () => {} }));
vi.mock("../../src/layers/auth-permissions.ts", () => ({
	repairAuthPermissions: () => {
		race.run();
		return undefined;
	},
}));

it("does not follow a crash log symlink swapped in after permission repair", () => {
	const dir = mkdtempSync(join(tmpdir(), "log-race-"));
	const target = join(dir, "target");
	const path = join(dir, "crashes.json");
	writeFileSync(target, "untouched");
	const swap = vi.fn(() => {
		if (existsSync(path)) rmSync(path);
		symlinkSync(target, path);
	});
	race.run = swap;
	try {
		expect(recordCrash({ kind: "fatal_error", error: new Error("crash"), cwd: dir }, path)).toBeUndefined();
		expect(swap).toHaveBeenCalledTimes(1);
		expect(lstatSync(path).isSymbolicLink()).toBe(true);
		expect(readFileSync(target, "utf8")).toBe("untouched");
	} finally {
		race.run = () => {};
		rmSync(dir, { recursive: true, force: true });
	}
});
