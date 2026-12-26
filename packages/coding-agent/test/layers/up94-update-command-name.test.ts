// Self-update results and errors name the command the user runs; help names the product.
import { ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type * as Config from "../../src/config.ts";
import { detectInstallMethod, ENV_AGENT_DIR, getPackageDir, getSelfUpdateCommand, VERSION } from "../../src/config.ts";
import { handlePackageCommand } from "../../src/package-manager-cli.ts";
import { spawnProcess, spawnProcessSync } from "../../src/utils/child-process.ts";
import { getLatestPiRelease } from "../../src/utils/version-check.ts";

// The shipped brand uses one word for both names, so only distinct values can show which one a line prints.
vi.mock("../../src/config.ts", async () => {
	const original = await vi.importActual<typeof Config>("../../src/config.ts");
	return {
		...original,
		APP_NAME: "trial-command",
		APP_PRODUCT_NAME: "Trial Product",
		detectInstallMethod: vi.fn(),
		getPackageDir: vi.fn(original.getPackageDir),
		getSelfUpdateCommand: vi.fn(),
	};
});
vi.mock("../../src/utils/child-process.ts", { spy: true });
vi.mock("../../src/utils/version-check.ts", { spy: true });

let dir: string;
let output: string[];
let exitCode: typeof process.exitCode;
beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "up94-update-"));
	mkdirSync(join(dir, "agent"));
	vi.stubEnv(ENV_AGENT_DIR, join(dir, "agent"));
	vi.stubEnv("PI_MANAGED_INSTALL_ROOT", undefined);
	vi.stubEnv("PI_SELF_UPDATE_COMMAND", undefined);
	vi.spyOn(process, "cwd").mockReturnValue(dir);
	exitCode = process.exitCode;
	process.exitCode = undefined;
	output = [];
	for (const method of ["log", "error"] as const)
		vi.spyOn(console, method).mockImplementation((...args) => void output.push(args.join(" ")));
	vi.mocked(getLatestPiRelease).mockResolvedValue({ version: "9999.0.0" });
	vi.mocked(spawnProcess).mockImplementation(() => {
		const child = new ChildProcess();
		queueMicrotask(() => child.emit("close", 0, null));
		return child;
	});
});
afterEach(() => {
	process.exitCode = exitCode;
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
	rmSync(dir, { recursive: true, force: true });
});

const updateSelf = async (...options: string[]) => {
	expect(await handlePackageCommand(["update", "--self", ...options])).toBe(true);
	const text = output.join("\n");
	expect(text).not.toContain("Trial Product");
	return text;
};

it("names the command when it is already up to date", async () => {
	vi.mocked(getLatestPiRelease).mockResolvedValue({ version: VERSION });
	expect(await updateSelf()).toContain(`trial-command is already up to date (v${VERSION})`);
	expect(spawnProcess).not.toHaveBeenCalled();
});

it("names the command when no release can be determined", async () => {
	vi.mocked(getLatestPiRelease).mockResolvedValue(undefined);
	expect(await updateSelf()).toContain("Could not determine latest trial-command version.");
	expect(process.exitCode).toBe(1);
});

it("names the command around a package manager update", async () => {
	vi.mocked(detectInstallMethod).mockReturnValue("pnpm");
	vi.mocked(getSelfUpdateCommand).mockReturnValue({ command: "updater", args: [], display: "updater" });
	const text = await updateSelf();
	expect(text).toContain("Updating trial-command with updater...");
	expect(text).toContain(`Updated trial-command from ${VERSION} to 9999.0.0`);
});

it("names the command after a configured update command", async () => {
	writeFileSync(join(dir, "agent", "settings.json"), JSON.stringify({ selfUpdateCommand: ["updater", "{version}"] }));
	vi.mocked(spawnProcessSync).mockReturnValue({
		pid: 0,
		output: [],
		stdout: "9999.0.0\n",
		stderr: "",
		status: 0,
		signal: null,
	});
	expect(await updateSelf()).toContain(`Updated trial-command from ${VERSION} to 9999.0.0`);
	expect(vi.mocked(spawnProcessSync).mock.lastCall?.[0]).toBe("trial-command");
});

it("names the command when a managed installation refuses --force", async () => {
	const root = join(dir, "managed");
	const release = join(root, "releases", VERSION);
	mkdirSync(release, { recursive: true });
	writeFileSync(
		join(root, "managed-install.json"),
		JSON.stringify({ kind: "pi-managed-install", schemaVersion: 1, layout: "releases-v1" }),
	);
	vi.stubEnv("PI_MANAGED_INSTALL_ROOT", root);
	vi.mocked(getPackageDir).mockReturnValue(release);
	expect(await updateSelf("--force")).toContain("Managed trial-command installations do not support --force");
	expect(process.exitCode).toBe(1);
});

it("keeps the product name in update help", async () => {
	expect(await handlePackageCommand(["update", "--help"])).toBe(true);
	const help = output.join("\n");
	expect(help).toContain("Update Trial Product, installed packages, or model catalogs.");
	expect(help).toContain("trial-command update [source|self|trial-command]");
});
