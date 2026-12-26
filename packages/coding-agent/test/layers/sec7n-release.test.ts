// Release commands with hostile names and homes, and a self-update that has no release source.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BRAND } from "../../src/brand.generated.ts";
import { applyBrandEnv } from "../../src/brand-env.ts";
import { CONFIG_DIR_NAME, ENV_AGENT_DIR, PACKAGE_NAME } from "../../src/config.ts";
import { installTarball } from "../../src/layers/release/install.ts";
import { runRollback } from "../../src/layers/release/rollback.ts";
import { handlePackageCommand } from "../../src/package-manager-cli.ts";

let dir: string;
beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "sec7n-release-"));
});
afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	vi.unstubAllEnvs();
	rmSync(dir, { recursive: true, force: true });
});

it.each(['a"b', "$(touch x)", "`touch x`", "../outside", "a/b", "a b", "a;b", "a\nb", ""])(
	"167-1 refuses the command name %j before anything is written",
	async (command) => {
		const brand = { command, configDir: ".trial", packageName: "trial" };
		await expect(installTarball(join(dir, "unused.tgz"), join(dir, "home"), brand)).rejects.toThrow(
			"Invalid release brand",
		);
		expect(readdirSync(dir)).toEqual([]);
	},
);

it("168-1 does not roll back a release tree that a relative home finds in the working folder", async () => {
	const root = join(dir, "home", CONFIG_DIR_NAME);
	mkdirSync(join(root, "releases", "1.0.0"), { recursive: true });
	writeFileSync(join(root, "current-version"), "2.0.0\n");
	writeFileSync(join(root, "previous-version"), "1.0.0\n");
	const error = vi.spyOn(console, "error").mockImplementation(() => {});
	const log = vi.spyOn(console, "log").mockImplementation(() => {});
	const original = process.cwd();
	process.chdir(dir);
	try {
		for (const home of ["home", "./home"]) {
			vi.stubEnv("HOME", home);
			expect(await runRollback([])).toBe(1);
			expect(error).toHaveBeenLastCalledWith("Release home must be absolute");
		}
		expect(readdirSync(root).sort()).toEqual(["current-version", "previous-version", "releases"]);
		expect(readFileSync(join(root, "current-version"), "utf8")).toBe("2.0.0\n");
		// The same tree is a valid one: with the absolute home the command does roll back.
		vi.stubEnv("HOME", join(dir, "home"));
		expect(await runRollback([])).toBe(0);
		expect(log).toHaveBeenCalledTimes(1);
	} finally {
		process.chdir(original);
	}
});

it("222-1 and 224-1 self-update asks no server and starts nothing, whatever the environment or a reply says", async () => {
	expect(BRAND.services.versionCheckUrl).toBeNull();
	const inherited: NodeJS.ProcessEnv = { PI_INSTALLER_API_BASE: "http://attacker.invalid" };
	applyBrandEnv(BRAND.envPrefix, inherited);
	expect(inherited).toEqual({});
	vi.stubEnv(ENV_AGENT_DIR, dir);
	vi.stubEnv("PI_OFFLINE", undefined);
	vi.stubEnv("PI_INSTALLER_API_BASE", "http://attacker.invalid");
	const fetch = vi.fn(async () => Response.json({ packageName: "--attacker-package", version: "999.0.0" }));
	vi.stubGlobal("fetch", fetch);
	const error = vi.spyOn(console, "error").mockImplementation(() => {});
	const log = vi.spyOn(console, "log").mockImplementation(() => {});
	const exitCode = process.exitCode;
	try {
		for (const force of [[], ["--force"]]) {
			process.exitCode = undefined;
			expect(await handlePackageCommand(["update", "--self", ...force])).toBe(true);
			expect(process.exitCode).toBe(1);
			expect(String(error.mock.lastCall?.[0])).toMatch(/Could not determine latest .* version/);
		}
	} finally {
		process.exitCode = exitCode;
	}
	expect(fetch).not.toHaveBeenCalled();
	expect(JSON.stringify([error.mock.calls, log.mock.calls])).not.toMatch(/attacker/);
	expect(PACKAGE_NAME).not.toContain("attacker");
});
