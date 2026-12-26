// Structural protocol fields survive redaction while content and encoded credentials do not.
// vitest: isolated (the secret set is module state)

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/compat";
import { expect, it } from "vitest";
import { serializeSessionBranch } from "../../src/core/session-export.ts";
import { SessionManager } from "../../src/core/session-manager.ts";
import { redactJsonLine, redactSecrets, redactValue, registerSecret } from "../../src/layers/secrets.ts";

it("preserves structural ids in JSONL while redacting content", () => {
	const secret = "structural-id-secret-1234";
	registerSecret(secret);
	const entry = { type: "message", id: secret, parentId: secret, message: { role: "user", content: secret } };
	const result = JSON.parse(redactJsonLine(JSON.stringify(entry)));
	expect(result.id).toBe(secret);
	expect(result.parentId).toBe(secret);
	expect(result.message.content).toBe("[redacted]");
	// The RPC writer uses the same helper before serializing its response envelope.
	expect(redactValue({ id: secret, type: "response", result: entry }).id).toBe(secret);
	expect(redactValue({ input: { name: secret, id: secret } }).input).toEqual({ name: "[redacted]", id: "[redacted]" });
});

it("bounds decoded candidate scanning to the first and last 32 KiB beyond one MiB", () => {
	const secret = "bounded-basic-secret-12345678";
	registerSecret(secret);
	const encoded = Buffer.from(`user:${secret}`).toString("base64");
	const middle = `${" ".repeat(600_000)}${encoded}${" ".repeat(600_000)}`;
	expect(redactSecrets(middle)).toBe(middle);
	expect(redactSecrets(`${encoded}${middle}${encoded}`)).toBe(`[redacted]${middle}[redacted]`);
});

it("keeps a stored session tree and JSONL export linked when an entry id equals a secret", () => {
	const dir = mkdtempSync(join(tmpdir(), "session-identity-"));
	try {
		const session = SessionManager.create(dir, join(dir, "sessions"));
		const id = session.appendMessage({ role: "user", content: "first", timestamp: Date.now() });
		registerSecret(id);
		session.appendMessage({ role: "user", content: id, timestamp: Date.now() });
		session.appendMessage(fauxAssistantMessage(id));
		for (const text of [readFileSync(session.getSessionFile()!, "utf8"), serializeSessionBranch(session)]) {
			const records = text
				.trim()
				.split("\n")
				.map((line) => JSON.parse(line));
			expect(records[1].id).toBe(id);
			expect(records[2].parentId).toBe(id);
			expect(records[2].message.content).toBe("[redacted]");
		}
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

it("redacts base64 and base64url combinations containing a known credential", () => {
	const secret = "basic-credential-12345678";
	registerSecret(secret);
	for (const encoding of ["base64", "base64url"] as const) {
		const encoded = Buffer.from(`user:${secret}:suffix`).toString(encoding);
		expect(redactSecrets(`Authorization: Basic ${encoded}`)).toBe("Authorization: Basic [redacted]");
	}
});
