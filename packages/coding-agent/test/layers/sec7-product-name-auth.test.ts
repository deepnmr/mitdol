// Auth help reports the same configured path used for credential persistence.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { printAuthCommandHelp } from "../../src/cli/auth-command.ts";
import { ENV_AGENT_DIR, getAuthPath } from "../../src/config.ts";
import { AuthStorage } from "../../src/core/auth-storage.ts";

describe("auth help credentials path", () => {
	it("names the file the default credential store actually writes", async () => {
		const folder = mkdtempSync(join(tmpdir(), "sec7-auth-"));
		const log = vi.spyOn(console, "log").mockImplementation(() => {});
		vi.stubEnv(ENV_AGENT_DIR, folder);
		try {
			printAuthCommandHelp();
			const help = String(log.mock.calls.at(-1)?.[0]);
			const printed = /Credentials are stored in (.+)\./.exec(help)?.[1];
			const actual = printed?.startsWith("~/") ? join(homedir(), printed.slice(2)) : printed;
			expect(actual).toBe(getAuthPath());
			await AuthStorage.create().modify("sec7-provider", async () => ({ type: "api_key", key: "local-marker" }));
			expect(JSON.parse(readFileSync(actual ?? "", "utf8"))["sec7-provider"].key).toBe("local-marker");
		} finally {
			log.mockRestore();
			vi.unstubAllEnvs();
			rmSync(folder, { recursive: true, force: true });
		}
	});
});
