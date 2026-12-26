import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { BRAND } from "../../src/brand.generated.ts";
import { handleLayerCommand, planLayers } from "../../src/layers/cli.ts";

describe("layer command trust and display", () => {
	it("does not mount relative launcher paths", () => {
		const folder = mkdtempSync(join(tmpdir(), "sec2-cli-"));
		try {
			mkdirSync(join(folder, "candidate"));
			writeFileSync(
				join(folder, "candidate", "layer.json"),
				JSON.stringify({ name: "safe-layer", version: "1.0.0", level: 1, engine: "*" }),
			);
			expect(planLayers(folder, [], false, folder, ["candidate"]).layers).toMatchObject([
				{ source: "candidate", state: "refused", code: "LAYER_MANIFEST_INVALID" },
			]);
		} finally {
			rmSync(folder, { recursive: true, force: true });
		}
	});
	it("prints bounded safe manifest diagnostics", async () => {
		const folder = mkdtempSync(join(tmpdir(), "sec2-cli-"));
		try {
			vi.stubEnv("PI_CODING_AGENT_DIR", folder);
			vi.stubEnv(`${BRAND.envPrefix}_CODING_AGENT_DIR`, folder);
			const candidate = join(folder, "candidate");
			mkdirSync(candidate);
			writeFileSync(join(candidate, "layer.json"), JSON.stringify({ name: "\u001b[2J".repeat(100) }));
			const output = vi.spyOn(console, "log").mockImplementation(() => {});
			await handleLayerCommand(["layers", "--layer", candidate]);
			expect(output.mock.calls.flat().join("\n")).not.toContain("\u001b");
		} finally {
			rmSync(folder, { recursive: true, force: true });
		}
	});
});
