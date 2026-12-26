import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { APP_NAME, CONFIG_DIR_NAME, PACKAGE_NAME } from "../../src/config.ts";
import { installTarball } from "../../src/layers/release/install.ts";
import { runRollback } from "../../src/layers/release/rollback.ts";

let temporary: string;
let home: string;

beforeEach(() => {
	temporary = mkdtempSync(join(tmpdir(), "u14-rollback-"));
	home = join(temporary, "home");
	mkdirSync(home);
	vi.stubEnv("HOME", home);
});

afterEach(() => {
	rmSync(temporary, { recursive: true, force: true });
	vi.unstubAllEnvs();
	vi.restoreAllMocks();
});

describe("managed release rollback", () => {
	it("returns 1 without changing the current release when no previous release exists", async () => {
		const root = join(home, CONFIG_DIR_NAME);
		mkdirSync(root);
		writeFileSync(join(root, "current-version"), "1.0.0\n");
		expect(await runRollback([])).toBe(1);
		expect(readFileSync(join(root, "current-version"), "utf8")).toBe("1.0.0\n");
	});

	it("consumes previous release history and prints from/to versions", async () => {
		for (const version of ["1.0.0", "1.0.1"]) {
			const source = join(temporary, version);
			mkdirSync(join(source, "package"), { recursive: true });
			writeFileSync(
				join(source, "package/package.json"),
				JSON.stringify({ name: PACKAGE_NAME, version, bin: { [APP_NAME]: "cli.cjs" } }),
			);
			writeFileSync(join(source, "package/cli.cjs"), `console.log('${version}')`);
			const archive = join(temporary, `${version}.tgz`);
			execFileSync("tar", ["-czf", archive, "-C", source, "package"]);
			await installTarball(archive, home, {
				command: APP_NAME,
				configDir: CONFIG_DIR_NAME,
				packageName: PACKAGE_NAME,
			});
		}
		const log = vi.spyOn(console, "log");
		expect(await runRollback([])).toBe(0);
		expect(log).toHaveBeenCalledWith(`${APP_NAME}: 1.0.1 -> 1.0.0`);
		expect(existsSync(join(home, CONFIG_DIR_NAME, "previous-version"))).toBe(false);
		expect(await runRollback([])).toBe(1);
		expect(readFileSync(join(home, CONFIG_DIR_NAME, "current-version"), "utf8")).toBe("1.0.0\n");
	});
});
