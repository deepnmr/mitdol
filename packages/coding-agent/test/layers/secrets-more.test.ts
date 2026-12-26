// Secret collection handles nested credential wire formats and streaming boundaries.
// vitest: isolated (the secret set is module state)
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
	collectCredentialText,
	collectKnownSecrets,
	createStreamRedactor,
	redactJsonLine,
	redactSecrets,
	registerSecret,
	secretCount,
} from "../../src/layers/secrets.ts";

describe("credential wire format collection", () => {
	it("passes an empty registry through and enforces the eight character minimum", () => {
		expect(redactSecrets("visible")).toBe("visible");
		const stream = createStreamRedactor();
		expect(stream.push("visible") + stream.flush()).toBe("visible");
		registerSecret("1234567");
		expect(secretCount()).toBe(0);
		registerSecret("12345678");
		registerSecret("12345678");
		expect(secretCount()).toBe(1);
	});
	it("walks arrays, inherited sensitivity, nulls and noncredential values", () => {
		collectCredentialText("invalid json");
		collectCredentialText("null");
		collectCredentialText(
			JSON.stringify({
				plain: "public-value-more",
				token: [null, 7, true, { nested: "nested-value-more" }],
				env: { CUSTOM: ["nested-env-more"] },
				config: [{ password: "password-more-value" }],
			}),
		);
		for (const value of ["nested-value-more", "nested-env-more", "password-more-value"])
			expect(redactSecrets(value)).toBe("[redacted]");
		expect(redactSecrets("public-value-more")).toBe("public-value-more");
	});
	it("reads BOM credential files and ignores undefined environment values", () => {
		const dir = mkdtempSync(join(tmpdir(), "secret-more-"));
		try {
			writeFileSync(join(dir, "auth.json"), "broken");
			writeFileSync(join(dir, "mcp-auth.json"), '\uFEFF{"secret":"file-secret-more"}');
			collectKnownSecrets(dir, { API_KEY: undefined, NORMAL: "visible-env-more", PASSWORD: "env-password-more" });
			expect(redactSecrets("file-secret-more env-password-more visible-env-more")).toBe(
				"[redacted] [redacted] visible-env-more",
			);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});

describe("stream credential redaction", () => {
	it("redacts raw and JSON escaped forms and flushes only once", () => {
		const secret = 'quoted-secret-"\\\n-more';
		registerSecret(secret);
		expect(JSON.parse(redactJsonLine(JSON.stringify({ secret })))).toEqual({ secret: "[redacted]" });
		for (let index = 1; index < secret.length; index++) {
			const stream = createStreamRedactor();
			expect(
				stream.push(`prefix ${secret.slice(0, index)}`) +
					stream.push(`${secret.slice(index)} suffix`) +
					stream.flush(),
			).toBe("prefix [redacted] suffix");
			expect(stream.flush()).toBe("");
		}
	});
	it("refreshes the matcher when credentials arrive during a stream", () => {
		const stream = createStreamRedactor();
		const prefix = stream.push("ordinary ");
		registerSecret("late-stream-secret-more");
		expect(prefix + stream.push("late-stream-secret-more tail") + stream.flush()).toBe("ordinary [redacted] tail");
	});
});
