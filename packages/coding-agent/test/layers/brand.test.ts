import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { BRAND } from "../../src/brand.generated.ts";

describe("source CLI brand isolation", () => {
	it("uses only the branded home directory and ignores inherited PI overrides", () => {
		const temp = mkdtempSync(join(tmpdir(), "brand-cli."));
		try {
			const home = join(temp, "home");
			const trap = join(temp, "trap");
			mkdirSync(home);
			mkdirSync(trap);
			for (const name of [".pi", ".senpi", ".omo", ".other-agent"]) mkdirSync(join(home, name));
			const src = fileURLToPath(new URL("../../src/", import.meta.url));
			const env = {
				...process.env,
				HOME: home,
				PI_CODING_AGENT_DIR: trap,
				PI_CODING_AGENT_SESSION_DIR: trap,
				[`${BRAND.envPrefix}_OFFLINE`]: "1",
			};
			const run = (arg: string) =>
				execFileSync(
					process.execPath,
					["--import", pathToFileURL(join(src, "experimental/source-resolver.ts")).href, join(src, "cli.ts"), arg],
					{ env, encoding: "utf8", timeout: 60000 },
				);
			expect(run("--version").trim()).toBe(BRAND.version);
			expect(run("--help")).toContain(BRAND.command);
			run("--list-models");
			expect(readdirSync(home).sort()).toEqual([".pi", ".senpi", ".omo", ".other-agent", BRAND.configDir].sort());
			expect(readdirSync(trap)).toEqual([]);
			for (const name of [".pi", ".senpi", ".omo", ".other-agent"])
				expect(readdirSync(join(home, name))).toEqual([]);
		} finally {
			rmSync(temp, { recursive: true, force: true });
		}
	}, 120000);
});
