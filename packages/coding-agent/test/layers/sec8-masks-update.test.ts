// Self-update output masks credentials of the configured commands. No update command is started.
import { ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { detectInstallMethod, ENV_AGENT_DIR, getSelfUpdateCommand } from "../../src/config.ts";
import { handlePackageCommand } from "../../src/package-manager-cli.ts";
import { spawnProcess } from "../../src/utils/child-process.ts";
import { getLatestPiRelease } from "../../src/utils/version-check.ts";

vi.mock("../../src/config.ts", { spy: true });
vi.mock("../../src/utils/child-process.ts", { spy: true });
vi.mock("../../src/utils/version-check.ts", { spy: true });

let dir: string;
let output: string[];
let exitCode: typeof process.exitCode;
beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "sec8-update-"));
	mkdirSync(join(dir, "agent"));
	vi.stubEnv(ENV_AGENT_DIR, join(dir, "agent"));
	vi.spyOn(process, "cwd").mockReturnValue(dir);
	exitCode = process.exitCode;
	output = [];
	for (const method of ["log", "error"] as const)
		vi.spyOn(console, method).mockImplementation((...args) => void output.push(args.join(" ")));
	vi.mocked(getLatestPiRelease).mockResolvedValue({ version: "9999.0.0" });
	vi.mocked(spawnProcess).mockImplementation(() => {
		const child = new ChildProcess();
		queueMicrotask(() => child.emit("close", 1, null));
		return child;
	});
});
afterEach(() => {
	process.exitCode = exitCode;
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
	rmSync(dir, { recursive: true, force: true });
});

const writeSettings = (settings: object) =>
	writeFileSync(join(dir, "agent", "settings.json"), JSON.stringify(settings));

it("170-1 masks the failing package manager command in the progress, error and fallback lines", async () => {
	const password = "registryFake".repeat(2);
	const token = "argumentFake".repeat(2);
	const npmCommand = [
		"npm",
		`--registry=https://${["user", password].join(":")}@registry.invalid/`,
		`--//registry.invalid/:_authToken=${token}`,
	];
	writeSettings({ npmCommand });
	vi.mocked(detectInstallMethod).mockReturnValue("npm");
	vi.mocked(getSelfUpdateCommand).mockImplementation((_name, command = []) => ({
		command: command[0],
		args: command.slice(1),
		display: command.join(" "),
	}));
	expect(await handlePackageCommand(["update", "--self"])).toBe(true);
	expect(process.exitCode).toBe(1);
	expect(vi.mocked(spawnProcess).mock.lastCall?.[1]).toEqual(npmCommand.slice(1));
	const text = output.join("\n");
	expect(text).toMatch(/Updating .* with npm .*\[redacted\]/);
	expect(text).toMatch(/Error: npm .*\[redacted\].*exited with code 1/);
	expect(text).toMatch(/run this command yourself: npm .*\[redacted\]/);
	for (const value of [password, token]) expect.soft(text).not.toContain(value);
});

it("170-1 masks the failing configured self-update command", async () => {
	const token = "configuredFake".repeat(2);
	writeSettings({ selfUpdateCommand: ["updater", "--token", token, "{version}"] });
	expect(await handlePackageCommand(["update", "--self"])).toBe(true);
	expect(process.exitCode).toBe(1);
	expect(vi.mocked(spawnProcess).mock.lastCall?.[1]).toEqual(["--token", token, "9999.0.0"]);
	const text = output.join("\n");
	expect(text).toContain("Error: updater --token [redacted] 9999.0.0 exited with code 1");
	expect(text).not.toContain(token);
});
