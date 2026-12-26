// New logins are known to the redactor before they can fail to be saved, and broken files are never quoted.
// vitest: isolated (registers process-wide secrets)
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ENV_AGENT_DIR } from "../../src/config.ts";
import { AuthStorage, FileAuthStorageBackend, ReadOnlyAuthStorage } from "../../src/core/auth-storage.ts";
import { McpOAuthCredentialStore } from "../../src/extensions/mcp/oauth.ts";
import { redactSecrets, secretCount } from "../../src/layers/secrets.ts";

let dir: string;
let path: string;
beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "cred-store-"));
	path = join(dir, "auth.json");
});
afterEach(() => {
	vi.unstubAllEnvs();
	rmSync(dir, { recursive: true, force: true });
});

it("068-1 registers a new login before a refused synchronous write", () => {
	const token = "refused-sync-token-0123456789";
	expect(() =>
		new FileAuthStorageBackend(path).withLock(() => {
			chmodSync(path, 0o400);
			return { result: undefined, next: JSON.stringify({ server: { access_token: token } }) };
		}),
	).toThrow("EACCES");
	expect(redactSecrets(token)).toBe("[redacted]");
});

it("068-1 registers a new login before a refused or aborted asynchronous write", async () => {
	const backend = new FileAuthStorageBackend(path);
	const refused = "refused-async-token-0123456789";
	await expect(
		backend.withLockAsync(async () => {
			chmodSync(path, 0o400);
			return { result: undefined, next: JSON.stringify({ server: { access_token: refused } }) };
		}),
	).rejects.toThrow("EACCES");
	expect(redactSecrets(refused)).toBe("[redacted]");
	const aborted = "aborted-async-token-0123456789";
	const controller = new AbortController();
	await expect(
		backend.withLockAsync(
			async () => {
				controller.abort();
				return { result: undefined, next: JSON.stringify({ server: { access_token: aborted } }) };
			},
			{ signal: controller.signal },
		),
	).rejects.toThrow();
	expect(redactSecrets(aborted)).toBe("[redacted]");
});

it("068-2 reports a broken credential file without quoting it", async () => {
	const value = "dummyvalue0123456789";
	writeFileSync(path, `{"example":{"type":"api_key","key":${value}}}`);
	const attempts = [
		() => new ReadOnlyAuthStorage(path).read("example"),
		() => AuthStorage.create(path).modify("example", async () => undefined),
		() => AuthStorage.create(path).read("example", { signal: new AbortController().signal }),
	];
	for (const attempt of attempts) {
		const message = await attempt().then(
			() => "no error",
			(error: unknown) => (error instanceof Error ? `${error.message}${String(error.cause ?? "")}` : String(error)),
		);
		expect.soft(message).toContain(`${path} is not valid JSON at line 1, column 36 (unexpected character)`);
		expect.soft(message).toContain("Fix the file, or delete it and sign in again.");
		expect.soft(message).not.toContain(value.slice(0, 5));
	}
});

it("068-2 names the broken MCP credential file, the place and the repair without quoting it", () => {
	const token = "sec7xFakeToken0123456789";
	vi.stubEnv(ENV_AGENT_DIR, dir);
	const mcpPath = join(dir, "mcp-auth.json");
	const url = "https://server.invalid/mcp";
	for (const [content, place] of [
		[`{\n  "server": {\n    "access_token": ${token}\n  }\n}`, "line 3, column 21 (unexpected character)"],
		[`{\n  "server": "${token}`, "line 2, column 38 (the text ends too early)"],
		[`{"a": "${token}" "b": 1}`, "line 1, column 34 (expected ',' or '}')"],
		[`{"a": "x\n${token}"}`, "line 1, column 9 (invalid character in a text)"],
		[`{"a": 1}${token}`, "line 1, column 9 (text after the end)"],
	]) {
		writeFileSync(mcpPath, content);
		const store = new McpOAuthCredentialStore();
		for (const attempt of [
			() => store.tokens("server", url),
			() => store.forServer("server", url).load(),
			() => store.remove("server", url),
		]) {
			let message = "no error";
			try {
				attempt();
			} catch (error) {
				message = error instanceof Error ? `${error.message}${String(error.cause ?? "")}` : String(error);
			}
			expect.soft(message).toContain(`${mcpPath} is not valid JSON at ${place}`);
			expect.soft(message).toContain("Fix the file, or delete it and sign in again.");
			const words = message.replaceAll(mcpPath, "");
			for (let i = 0; i + 3 <= token.length; i++) expect.soft(words).not.toContain(token.slice(i, i + 3));
		}
		expect(readFileSync(mcpPath, "utf8")).toBe(content);
	}
});

it("068-3 read-only storage returns a command key unresolved, so it holds no value to register", async () => {
	const command = "!printf never-run-by-read-only-storage";
	writeFileSync(path, JSON.stringify({ example: { type: "api_key", key: command } }));
	const storage = new ReadOnlyAuthStorage(path);
	const credential = await storage.read("example");
	expect(credential).toEqual({ type: "api_key", key: command });
	const before = secretCount();
	await storage.read("example");
	expect(secretCount()).toBe(before);
	expect(redactSecrets("never-run-by-read-only-storage")).toBe("never-run-by-read-only-storage");
});
