// Layer CLI text reports, trust validation, and launcher errors remain observable.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENV_AGENT_DIR } from "../../src/config.ts";
import { handleLayerCommand } from "../../src/layers/cli.ts";

let dir: string;
let agent: string;
beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "cli-more-"));
	agent = join(dir, "agent");
	mkdirSync(agent);
	vi.stubEnv(ENV_AGENT_DIR, agent);
	vi.spyOn(console, "log").mockImplementation(() => {});
	vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
	rmSync(dir, { recursive: true, force: true });
});

describe("layer CLI text reports", () => {
	it("prints the empty plan and text capability list", async () => {
		expect(await handleLayerCommand(["layers"])).toBe(0);
		expect(console.log).toHaveBeenCalledWith("no layers");
		expect(await handleLayerCommand(["capabilities"])).toBe(0);
		expect(vi.mocked(console.log).mock.calls.some(([value]) => String(value).includes("layer API"))).toBe(true);
	});
	it("prints settings problems, malformed manifests and ready and refused layers", async () => {
		const ready = join(dir, "ready");
		const wrong = join(dir, "wrong");
		const broken = join(dir, "broken");
		for (const folder of [ready, wrong, broken]) mkdirSync(folder);
		for (const folder of [ready, wrong]) writeFileSync(join(folder, "index.ts"), "export default () => {};\n");
		writeFileSync(
			join(ready, "layer.json"),
			JSON.stringify({ name: "ready", level: 1, version: "1.0.0", engine: "^1.0.0" }),
		);
		writeFileSync(
			join(wrong, "layer.json"),
			JSON.stringify({ name: "wrong", level: 1, version: "1.0.0", engine: "^99.0.0" }),
		);
		writeFileSync(join(broken, "layer.json"), "{");
		writeFileSync(join(agent, "engine.json"), "{");
		expect(
			await handleLayerCommand(["layers", "--layer", ready, "--layer", wrong, "--layer", broken, "--trust-layer"]),
		).toBe(0);
		const output = vi
			.mocked(console.log)
			.mock.calls.map(([value]) => String(value))
			.join("\n");
		expect(output).toContain("settings ");
		expect(output).toContain("ready   ready");
		expect(output).toContain("LAYER_MANIFEST_INVALID");
		expect(output).toContain("LAYER_ENGINE_API_MISMATCH");
	});
});

describe("layer CLI usage and trust settings", () => {
	it("reports missing trust arguments and non-object settings", async () => {
		for (const action of ["trust", "untrust"]) expect(await handleLayerCommand(["layer", action])).toBe(1);
		writeFileSync(join(agent, "engine.json"), "null");
		expect(await handleLayerCommand(["layer", "trust", dir])).toBe(1);
		expect(readFileSync(join(agent, "engine.json"), "utf8")).toBe("null");
	});
	it("replaces invalid layer and trusted sections without losing other settings", async () => {
		for (const layers of [null, { trusted: 3 }, { trusted: [5, dir] }]) {
			writeFileSync(join(agent, "engine.json"), JSON.stringify({ layers, preserved: true }));
			expect(await handleLayerCommand(["layer", "trust", dir])).toBe(0);
			expect(JSON.parse(readFileSync(join(agent, "engine.json"), "utf8"))).toMatchObject({
				preserved: true,
				layers: { trusted: [expect.any(String)] },
			});
		}
	});
});

describe("layer CLI launchers", () => {
	it("rejects missing launcher arguments and invalid layer folders", async () => {
		for (const args of [[], ["--bin-dir", dir], [dir], [dir, "--bin-dir", join(dir, "bin")]])
			expect(await handleLayerCommand(["layer", "link", ...args])).toBe(1);
	});
	it("writes a launcher for a declared product", async () => {
		writeFileSync(
			join(dir, "layer.json"),
			JSON.stringify({
				name: "product",
				version: "1.0.0",
				level: 1,
				engine: "^1.0.0",
				product: { command: "test-face", displayName: "Test Face", configDir: ".test-face" },
			}),
		);
		const bin = join(dir, "bin");
		expect(await handleLayerCommand(["layer", "link", dir, "--bin-dir", bin])).toBe(0);
		expect(existsSync(join(bin, "test-face"))).toBe(true);
		expect(readFileSync(join(bin, "test-face"), "utf8")).toContain('"$@"');
	});
	it("routes wake, rollback and update argument errors", async () => {
		expect(await handleLayerCommand(["wake"])).toBe(1);
		expect(await handleLayerCommand(["rollback", "--prefix", join(dir, "missing")])).toBe(1);
		expect(await handleLayerCommand(["update", "--from"])).toBe(1);
	});
});
