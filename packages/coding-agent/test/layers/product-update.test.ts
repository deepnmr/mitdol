import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { printHelp } from "../../src/cli/args.ts";
import { ENGINE_NAME, VERSION } from "../../src/config.ts";
import { DefaultPackageManager } from "../../src/core/package-manager.ts";
import { handleLayerCommand } from "../../src/layers/cli.ts";
import * as product from "../../src/layers/product.ts";
import { handlePackageCommand } from "../../src/package-manager-cli.ts";
import * as releases from "../../src/utils/version-check.ts";

const originalExitCode = process.exitCode;
beforeEach(() => {
	process.exitCode = 0;
	vi.spyOn(product, "productFace").mockReturnValue({
		layer: "example",
		version: VERSION,
		command: "example",
		displayName: "Example",
		configDir: ".example",
	});
	vi.spyOn(console, "log").mockImplementation(() => {});
	vi.spyOn(console, "error").mockImplementation(() => {});
	vi.spyOn(releases, "getLatestPiRelease").mockResolvedValue({ version: VERSION });
	vi.spyOn(DefaultPackageManager.prototype, "update").mockResolvedValue(undefined);
});

afterEach(() => {
	process.exitCode = originalExitCode;
});

it("only advertises extension and model updates for products without a release check", async () => {
	printHelp();
	await handlePackageCommand(["update", "--help"]);
	const help = vi.mocked(console.log).mock.calls.flat().join("\n");
	expect(help).not.toMatch(/SELF_UPDATE_COMMAND|\|self|--self|--from|--all\b|--force\b/);
	expect(help).toContain("--extensions");
	expect(help).toContain("--models");
});

it.each(["", "self", ENGINE_NAME, "--self", "--all", "--self --extensions"])(
	"rejects update %s before any lookup or extension work",
	async (target) => {
		await handlePackageCommand(["update", ...target.split(" ").filter(Boolean)]);
		expect(releases.getLatestPiRelease).not.toHaveBeenCalled();
		expect(DefaultPackageManager.prototype.update).not.toHaveBeenCalled();
		expect(process.exitCode).toBe(1);
		expect(console.error).toHaveBeenCalledWith(expect.stringContaining("See the product instructions."));
	},
);

it("also refuses local engine activation through a derived product", async () => {
	expect(await handleLayerCommand(["update", "--from", "missing.tgz"])).toBe(1);
	expect(console.error).toHaveBeenCalledWith(expect.stringContaining("See the product instructions."));
});

it("keeps the engine's own self-update check", async () => {
	vi.mocked(product.productFace).mockReturnValue(undefined);
	await handlePackageCommand(["update"]);
	expect(releases.getLatestPiRelease).toHaveBeenCalledWith(VERSION, { retry: true });
	expect(process.exitCode).toBe(0);
});

it.each([
	{ args: ["--extensions"], source: undefined },
	{ args: ["--extension", ENGINE_NAME], source: ENGINE_NAME },
	{ args: ["npm:example"], source: "npm:example" },
])("keeps product extension updates for $args", async ({ args, source }) => {
	await handlePackageCommand(["update", ...args]);
	expect(DefaultPackageManager.prototype.update).toHaveBeenCalledWith(source);
	expect(releases.getLatestPiRelease).not.toHaveBeenCalled();
	expect(process.exitCode).toBe(0);
});
