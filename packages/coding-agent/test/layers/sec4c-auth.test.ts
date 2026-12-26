// Read-only credential inspection must not acquire command execution.
// vitest: isolated (the secret set is module state)
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { ReadOnlyAuthStorage } from "../../src/core/auth-storage.ts";
import { redactSecrets } from "../../src/layers/secrets.ts";

it("returns command-form keys untouched without executing or registering their output", async () => {
	const dir = mkdtempSync(join(tmpdir(), "readonly-command-"));
	const secret = "readonly-output-canary-12345";
	const command = `!printf ${secret}`;
	try {
		const path = join(dir, "auth.json");
		writeFileSync(path, JSON.stringify({ example: { type: "api_key", key: command } }));
		expect(await new ReadOnlyAuthStorage(path).read("example")).toEqual({ type: "api_key", key: command });
		expect(redactSecrets(secret)).toBe(secret);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
