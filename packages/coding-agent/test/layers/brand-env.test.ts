import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { BRAND } from "../../src/brand.generated.ts";
import { applyBrandEnv } from "../../src/brand-env.ts";
import { setEngineVariable } from "../../src/brand-vars.ts";

describe("brand environment", () => {
	it("is a module that depends on nothing but its own prefix", () => {
		// A bundler runs a module's imports before the module. If this one imported shared code, modules that
		// read the environment at load (the product face, the settings folder) would run before the environment
		// is normalized: that happened in the bundled build once.
		const source = readFileSync(fileURLToPath(new URL("../../src/brand-env.ts", import.meta.url)), "utf8");
		const imports = [...source.matchAll(/^import .* from "(.+)";$/gm)].map((match) => match[1]);
		expect(imports).toEqual(["./brand-prefix.generated.ts"]);
	});
	it("sets an engine-decided variable so that a child engine process still sees it", () => {
		const env: NodeJS.ProcessEnv = {};
		setEngineVariable("OFFLINE", "1", env);
		expect(env.PI_OFFLINE).toBe("1");
		// What a child engine does at its start: drop inherited internal names, map the public ones back.
		applyBrandEnv(BRAND.envPrefix, env);
		expect(env.PI_OFFLINE).toBe("1");
	});
	it("removes inherited PI variables", () => {
		const env = { PI_CODING_AGENT_DIR: "/trap", PI_OFFLINE: "1", HOME: "/home" };
		applyBrandEnv("BRANDTEST", env);
		expect(env).toEqual({ HOME: "/home" });
	});
	it("maps public variables and preserves them for child processes", () => {
		const env: NodeJS.ProcessEnv = { BRANDTEST_OFFLINE: "1", PI_OFFLINE: "old" };
		applyBrandEnv("BRANDTEST", env);
		expect(env).toEqual({ BRANDTEST_OFFLINE: "1", PI_OFFLINE: "1" });
		applyBrandEnv("BRANDTEST", env);
		expect(env.PI_OFFLINE).toBe("1");
	});
	it("leaves the PI prefix unchanged", () => {
		const env = { PI_OFFLINE: "1", OTHER: "value" };
		applyBrandEnv("PI", env);
		expect(env).toEqual({ PI_OFFLINE: "1", OTHER: "value" });
	});
});
