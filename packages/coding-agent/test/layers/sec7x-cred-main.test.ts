// An inline API key is known to the redactor before any subcommand handler sees the arguments.
// vitest: isolated (the secret registry belongs to this module graph)
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ENV_AGENT_DIR } from "../../src/config.ts";
import { redactSecrets, secretCount } from "../../src/layers/secrets.ts";
import { main } from "../../src/main.ts";

let dir: string;
beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "cred-main-"));
	vi.stubEnv(ENV_AGENT_DIR, dir);
	vi.spyOn(console, "log").mockImplementation(() => {});
	vi.spyOn(process, "exit").mockImplementation(() => {
		throw new Error("exit");
	});
});
afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
	process.exitCode = undefined;
	rmSync(dir, { recursive: true, force: true });
});

it.each([
	["install", (key: string) => ["install", `--api-key=${key}`, "x"]],
	["config", (key: string) => ["config", "--api-key", key]],
	["mcp", (key: string) => ["mcp", `--api-key=${key}`]],
])("209-2 registers the key given to %s before the subcommand runs", async (name, args) => {
	const key = `sec7x-${name}-credential-0123456789`;
	const known: string[] = [];
	// What the subcommand's own error output can mask at the moment it is written.
	vi.spyOn(console, "error").mockImplementation(() => {
		known.push(redactSecrets(key));
	});
	await main(["--offline", ...args(key)].slice(1)).catch((error: Error) => expect(error.message).toBe("exit"));
	expect(known[0]).toBe("[redacted]");
});

it("209-2 registers an inline key given to auth and nothing for its bare --api-key switch", async () => {
	const key = "sec7x-auth-credential-0123456789";
	vi.spyOn(console, "error").mockImplementation(() => {});
	await main(["auth", "login", "no-such-provider", `--api-key=${key}`]).catch(() => {});
	expect(redactSecrets(key)).toBe("[redacted]");
	const before = secretCount();
	await main(["auth", "login", "--api-key", "no-such-provider"]).catch(() => {});
	await main(["auth", "login", "no-such-provider", "--api-key", "--no-browser"]).catch(() => {});
	expect(secretCount()).toBe(before);
});
