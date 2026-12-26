// The trust command's settings write and the plan's view of launcher entries.
import {
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	realpathSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BRAND } from "../../src/brand.generated.ts";
import { ENV_AGENT_DIR } from "../../src/config.ts";
import { handleLayerCommand } from "../../src/layers/cli.ts";

let dir: string;
beforeEach(() => {
	dir = realpathSync(mkdtempSync(join(tmpdir(), "sec7x-cli-")));
	vi.stubEnv(ENV_AGENT_DIR, dir);
});
afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
});

it("095-1 trust does not write through a link planted at the old temporary name", async () => {
	const layer = join(dir, "candidate");
	mkdirSync(layer);
	const victim = join(dir, "victim");
	writeFileSync(victim, "unchanged");
	symlinkSync(victim, join(dir, `engine.json.${process.pid}.tmp`));
	vi.spyOn(console, "log").mockImplementation(() => {});
	expect(await handleLayerCommand(["layer", "trust", layer])).toBe(0);
	expect(readFileSync(victim, "utf8")).toBe("unchanged");
	expect(JSON.parse(readFileSync(join(dir, "engine.json"), "utf8"))).toEqual({ layers: { trusted: [layer] } });
	expect(readdirSync(dir).sort()).toEqual(["candidate", "engine.json", `engine.json.${process.pid}.tmp`, "victim"]);
});

it("100-1 100-2 the layers command reports a relative launcher entry and an unreadable layers folder", async () => {
	writeFileSync(join(dir, "layers"), "not a folder");
	vi.stubEnv("PI_PRODUCT_LAYERS", "candidate");
	const log = vi.spyOn(console, "log").mockImplementation(() => {});
	expect(await handleLayerCommand(["layers", "--json"])).toBe(0);
	const report = JSON.parse(String(log.mock.calls[0]?.[0]));
	expect(report.layers).toEqual([
		expect.objectContaining({ source: join(dir, "layers"), state: "refused", code: "LAYER_MANIFEST_INVALID" }),
		expect.objectContaining({
			source: "candidate",
			state: "refused",
			message: expect.stringContaining(`${BRAND.envPrefix}_PRODUCT_LAYERS`),
		}),
	]);
});
