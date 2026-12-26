import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { BRAND } from "../../src/brand.generated.ts";
import { handleLayerCommand } from "../../src/layers/cli.ts";

describe("trust removal spellings", () => {
	it("removes deleted folders through ancestor links and legacy relative entries", async () => {
		const dir = mkdtempSync(join(tmpdir(), "sec3b-cli-"));
		try {
			vi.stubEnv(`${BRAND.envPrefix}_CODING_AGENT_DIR`, dir);
			vi.stubEnv("PI_CODING_AGENT_DIR", dir);
			vi.spyOn(console, "log").mockImplementation(() => {});
			vi.spyOn(console, "error").mockImplementation(() => {});
			mkdirSync(join(dir, "real"));
			symlinkSync(join(dir, "real"), join(dir, "alias"));
			const target = join(realpathSync(dir), "real", "removed");
			for (const stored of [target, relative(process.cwd(), target)]) {
				writeFileSync(join(dir, "engine.json"), JSON.stringify({ layers: { trusted: [stored] } }));
				expect(await handleLayerCommand(["layer", "untrust", join(dir, "alias", "removed")])).toBe(0);
				expect(JSON.parse(readFileSync(join(dir, "engine.json"), "utf8")).layers.trusted).toEqual([]);
			}
			expect(await handleLayerCommand(["layer", "untrust", target])).toBe(1);
		} finally {
			vi.restoreAllMocks();
			vi.unstubAllEnvs();
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
