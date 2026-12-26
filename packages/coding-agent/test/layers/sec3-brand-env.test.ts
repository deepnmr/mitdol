import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BRAND } from "../../src/brand.generated.ts";
import { applyBrandEnv } from "../../src/brand-env.ts";
import { setEngineVariable } from "../../src/brand-vars.ts";

describe("round 3 brand environment", () => {
	it("normalizes Windows names case insensitively", () => {
		const env = { Pi_OFFLINE: "inherited", trial_offline: "public", pi_CODING_AGENT_DIR: "unsafe" };
		applyBrandEnv("TRIAL", env, "win32");
		expect(env).toEqual({ trial_offline: "public", PI_OFFLINE: "public" });
	});
	it("retains engine decisions across child normalization", () => {
		const env = {};
		setEngineVariable("OFFLINE", "1", env);
		applyBrandEnv(BRAND.envPrefix, env);
		expect(env).toHaveProperty("PI_OFFLINE", "1");
	});
	it.each(["cli.ts", "bun/cli.ts", "rpc-entry.ts"])("normalizes before the first import in %s", (entry) => {
		const source = readFileSync(new URL(`../../src/${entry}`, import.meta.url), "utf8");
		expect(source.match(/^import\s+[^;]+;/m)?.[0]).toBe(
			`import "${entry.startsWith("bun/") ? "../" : "./"}brand-env.ts";`,
		);
	});
	it("keeps normalization independent of other modules", () => {
		const source = readFileSync(new URL("../../src/brand-env.ts", import.meta.url), "utf8");
		expect([...source.matchAll(/^import .*from "([^"]+)";/gm)].map((match) => match[1])).toEqual([
			"./brand-prefix.generated.ts",
		]);
	});
});
