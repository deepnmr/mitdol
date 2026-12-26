// Outgoing free text and encoded credential combinations are redacted.
// vitest: isolated (the secret set is module state)
import { expect, it } from "vitest";
import { redactSecrets, redactValue, registerSecret } from "../../src/layers/secrets.ts";

it("scans encoded credentials in the middle of strings up to one MiB", () => {
	const secret = ["middle", "credential", "example"].join("-");
	registerSecret(secret);
	const encoded = Buffer.from(`user:${secret}`).toString("base64");
	const padding = " ".repeat(80_000);
	expect(redactSecrets(`${padding}${encoded}${padding}`)).toBe(`${padding}[redacted]${padding}`);
});

it("redacts free names and custom types while preserving session identity", () => {
	const secret = ["free", "name", "example"].join("-");
	registerSecret(secret);
	expect(redactValue({ id: secret, name: secret, toolName: secret, customType: secret, fileName: secret })).toEqual({
		id: secret,
		name: "[redacted]",
		toolName: "[redacted]",
		customType: "[redacted]",
		fileName: "[redacted]",
	});
});
