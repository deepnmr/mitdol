// The layer subcommands: which folders the mount plan trusts, and adding and withdrawing trust.

import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENV_AGENT_DIR } from "../../src/config.ts";
import { handleLayerCommand, planLayers } from "../../src/layers/cli.ts";
import { ENGINE_SETTINGS_FILE, loadEngineSettings } from "../../src/layers/engine-settings.ts";

let root: string;
let agentDir: string;

function layerFolder(name: string, level = 1): string {
	const folder = join(root, name);
	mkdirSync(folder, { recursive: true });
	writeFileSync(join(folder, "layer.json"), JSON.stringify({ name, version: "1.0.0", level, engine: "^1.0.0" }));
	writeFileSync(join(folder, "index.ts"), "export default () => {};\n");
	return realpathSync(folder);
}

function states(report: ReturnType<typeof planLayers>): Record<string, string> {
	return Object.fromEntries(report.layers.map((row) => [row.name, row.code ?? row.state]));
}

beforeEach(() => {
	root = realpathSync(mkdtempSync(join(tmpdir(), "layer-cli-")));
	agentDir = join(root, "agent");
	mkdirSync(agentDir);
	vi.stubEnv(ENV_AGENT_DIR, agentDir);
	vi.spyOn(console, "log").mockImplementation(() => {});
	vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
	rmSync(root, { recursive: true, force: true });
});

describe("planLayers trust", () => {
	it("refuses a command line folder without the trust flag and accepts it with the flag", () => {
		const folder = layerFolder("given");
		expect(states(planLayers(agentDir, [folder], false, root))).toEqual({ given: "LAYER_UNTRUSTED" });
		expect(states(planLayers(agentDir, [folder], true, root))).toEqual({ given: "ready" });
	});

	it("trusts a launcher's own folders, and nothing else because of them", () => {
		const product = layerFolder("product");
		const other = layerFolder("other");
		const report = planLayers(agentDir, [other], false, root, [product]);
		expect(states(report)).toEqual({ product: "ready", other: "LAYER_UNTRUSTED" });
	});

	it("trusts a folder listed in the settings by its real path", () => {
		const folder = layerFolder("listed");
		writeFileSync(
			join(agentDir, ENGINE_SETTINGS_FILE),
			JSON.stringify({ layers: { paths: [folder], trusted: [folder] } }),
		);
		expect(states(planLayers(agentDir, [], false, root))).toEqual({ listed: "ready" });
	});
});

describe("engine settings folders", () => {
	it("ignores relative layer folders and says so", () => {
		const folder = layerFolder("absolute");
		writeFileSync(
			join(agentDir, ENGINE_SETTINGS_FILE),
			JSON.stringify({ layers: { paths: [folder, "./relative-layer"], trusted: [folder, "relative-layer"] } }),
		);
		const settings = loadEngineSettings(agentDir);
		expect(settings.layers.paths).toEqual([folder]);
		expect(settings.layers.trusted).toEqual([folder]);
		expect(settings.problem).toContain("./relative-layer");
		expect(settings.problem).toContain("relative-layer");
	});

	it("reports a file that is not a JSON object and falls back to the defaults", () => {
		writeFileSync(join(agentDir, ENGINE_SETTINGS_FILE), "[1, 2]");
		const settings = loadEngineSettings(agentDir);
		expect(settings.problem).toBe("the file is not a JSON object");
		expect(settings.layers).toMatchObject({ paths: [], trusted: [], quarantineAfter: 5 });
	});
});

describe("layer trust and untrust", () => {
	const trusted = (): string[] =>
		JSON.parse(readFileSync(join(agentDir, ENGINE_SETTINGS_FILE), "utf8")).layers.trusted;

	it("adds a folder once, by its real path", async () => {
		const folder = layerFolder("mine");
		const link = join(root, "link-to-mine");
		symlinkSync(folder, link);
		expect(await handleLayerCommand(["layer", "trust", link])).toBe(0);
		expect(await handleLayerCommand(["layer", "trust", folder])).toBe(0);
		expect(trusted()).toEqual([folder]);
	});

	it("withdraws trust through a link and for a folder that no longer exists", async () => {
		const folder = layerFolder("gone-later");
		const link = join(root, "link");
		symlinkSync(folder, link);
		await handleLayerCommand(["layer", "trust", folder]);
		expect(await handleLayerCommand(["layer", "untrust", link])).toBe(0);
		expect(trusted()).toEqual([]);

		await handleLayerCommand(["layer", "trust", folder]);
		rmSync(folder, { recursive: true });
		expect(await handleLayerCommand(["layer", "untrust", folder])).toBe(0);
		expect(trusted()).toEqual([]);
	});

	it("fails when the folder was not trusted, leaving the list as it was", async () => {
		const folder = layerFolder("kept");
		await handleLayerCommand(["layer", "trust", folder]);
		expect(await handleLayerCommand(["layer", "untrust", join(root, "never-trusted")])).toBe(1);
		expect(trusted()).toEqual([folder]);
	});

	it("refuses to trust a folder that does not exist", async () => {
		expect(await handleLayerCommand(["layer", "trust", join(root, "missing")])).toBe(1);
	});

	it("leaves an unreadable settings file untouched", async () => {
		const folder = layerFolder("any");
		writeFileSync(join(agentDir, ENGINE_SETTINGS_FILE), "{ not json");
		expect(await handleLayerCommand(["layer", "trust", folder])).toBe(1);
		expect(readFileSync(join(agentDir, ENGINE_SETTINGS_FILE), "utf8")).toBe("{ not json");
	});
});

describe("handleLayerCommand", () => {
	it("answers undefined for a command that is not a layer command", async () => {
		expect(await handleLayerCommand(["--version"])).toBeUndefined();
		expect(await handleLayerCommand(["update"])).toBeUndefined();
	});

	it("prints the capability list and the plan as JSON", async () => {
		const log = vi.mocked(console.log);
		expect(await handleLayerCommand(["capabilities", "--json"])).toBe(0);
		const capabilities = JSON.parse(String(log.mock.calls.at(-1)?.[0]));
		expect(capabilities.capabilities.length).toBeGreaterThanOrEqual(20);
		const folder = layerFolder("planned");
		expect(await handleLayerCommand(["layers", "--json", "--layer", folder, "--trust-layer"])).toBe(0);
		const plan = JSON.parse(String(log.mock.calls.at(-1)?.[0]));
		expect(plan.layers).toMatchObject([{ name: "planned", state: "ready", level: 1 }]);
	});
});
