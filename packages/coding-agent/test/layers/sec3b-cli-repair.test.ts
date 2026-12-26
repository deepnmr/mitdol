// vitest: isolated (product state is cached on first access)
import { mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { BRAND } from "../../src/brand.generated.ts";
import { handleLayerCommand } from "../../src/layers/cli.ts";
import * as product from "../../src/layers/product.ts";

describe("broken product repair commands", () => {
	it("keeps inspection, rollback, untrust, help and version reachable", async () => {
		const dir = mkdtempSync(join(tmpdir(), "sec3b-repair-"));
		try {
			vi.stubEnv("PI_PRODUCT_LAYER", join(dir, "missing"));
			vi.stubEnv("PI_CODING_AGENT_DIR", dir);
			// rollback works on the managed release folder under HOME: keep it inside the temporary folder too.
			vi.stubEnv("HOME", dir);
			vi.stubEnv("USERPROFILE", dir);
			expect(homedir()).toBe(dir);
			vi.stubEnv(`${BRAND.envPrefix}_CODING_AGENT_DIR`, dir);
			vi.stubEnv(`${BRAND.envPrefix}_PRODUCT_LAYER`, join(dir, "missing"));
			const errors = vi.spyOn(console, "error").mockImplementation(() => {});
			vi.spyOn(console, "log").mockImplementation(() => {});
			vi.spyOn(product, "productProblem").mockReturnValue("launching layer is missing");
			for (const args of [
				["layers"],
				["capabilities"],
				["rollback"],
				["layer", "untrust", "missing"],
				["--help"],
				["--version"],
			]) {
				await handleLayerCommand(args);
			}
			expect(errors.mock.calls.flat().join("\n")).not.toContain("The launching layer cannot be used");
			expect(await handleLayerCommand(["--version"])).toBeUndefined();
			expect(await handleLayerCommand(["--help"])).toBeUndefined();
		} finally {
			vi.restoreAllMocks();
			vi.unstubAllEnvs();
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
