// Known-secret registration owns process-wide state.
// vitest: isolated (requires an initially empty secret registry)
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/compat";
import { describe, expect, it, vi } from "vitest";
import { toProviderConfig } from "../../src/layers/scripted-provider.ts";
import {
	collectCredentialText,
	collectKnownSecrets,
	createEventRedactor,
	createStreamRedactor,
	redactJsonLine,
	redactSecrets,
	registerSecret,
	secretCount,
} from "../../src/layers/secrets.ts";

describe("known secrets", () => {
	it("returns the original string when no secrets are registered", () => {
		const text = "unchanged output";
		expect(secretCount()).toBe(0);
		expect(redactSecrets(text)).toBe(text);
	});
	it("ignores short values and deduplicates registration", () => {
		registerSecret("short");
		expect(secretCount()).toBe(0);
		registerSecret("credential-123456");
		registerSecret("credential-123456");
		expect(secretCount()).toBe(1);
		expect(redactSecrets("credential-123456 twice credential-123456")).toBe("[redacted] twice [redacted]");
	});
	it("matches escaped JSON and regex punctuation without corrupting JSON", () => {
		const secret = 'token"\\\n.*[123456]';
		registerSecret(secret);
		expect(JSON.parse(redactJsonLine(JSON.stringify({ secret })))).toEqual({ secret: "[redacted]" });
		expect(redactSecrets(secret)).toBe("[redacted]");
	});
	it("redacts credentials across every chunk boundary and flushes ordinary tails", () => {
		const secret = "stream-secret-0123456789";
		registerSecret(secret);
		for (let split = 1; split < secret.length; split++) {
			const stream = createStreamRedactor();
			expect(
				stream.push(`before ${secret.slice(0, split)}`) +
					stream.push(`${secret.slice(split)} after`) +
					stream.flush(),
			).toBe("before [redacted] after");
		}
	});
	it("rebuilds lazily and removes overlapping longer values first", () => {
		registerSecret("overlap-123456");
		redactSecrets("prime matcher");
		registerSecret("overlap-123456-longer");
		expect(redactSecrets("overlap-123456-longer overlap-123456")).toBe("[redacted] [redacted]");
	});
	it("registers twice escaped, URL, base64 and base64url credential forms", () => {
		const value = 'encoded-credential-"\\\n-한글-0123456789';
		registerSecret(value);
		const escaped = JSON.stringify(value).slice(1, -1);
		for (const form of [
			escaped,
			JSON.stringify(escaped).slice(1, -1),
			encodeURIComponent(value),
			Buffer.from(value).toString("base64"),
			Buffer.from(value).toString("base64url"),
		]) {
			expect(redactSecrets(form)).toBe("[redacted]");
		}
	});
	it("redacts JSON string values and keys without replacing numeric tokens", () => {
		const value = "1766620800123";
		registerSecret(value);
		expect(JSON.parse(redactJsonLine(JSON.stringify({ [value]: value, timestamp: Number(value) })))).toEqual({
			"[redacted]": "[redacted]",
			timestamp: Number(value),
		});
	});
	it("collects credential aliases and arbitrary header values from model files", () => {
		const dir = mkdtempSync(join(tmpdir(), "credential-aliases."));
		try {
			const names = [
				"apiKey",
				"passwd",
				"credential",
				"auth",
				"bearer",
				"cookie",
				"session",
				"signature",
				"private",
				"pat",
				"apikey",
			];
			const fields = Object.fromEntries(names.map((name) => [name, `field-${name}-9876543210`]));
			collectCredentialText(JSON.stringify(fields));
			writeFileSync(
				join(dir, "models.json"),
				JSON.stringify({ providers: { test: { headers: { "X-Custom": "model-header-9876543210" } } } }),
			);
			collectKnownSecrets(
				dir,
				Object.fromEntries(names.map((name) => [`CUSTOM_${name}`, `env-${name}-9876543210`])),
			);
			for (const name of names) {
				expect(redactSecrets(fields[name]!)).toBe("[redacted]");
				expect(redactSecrets(`env-${name}-9876543210`)).toBe("[redacted]");
			}
			expect(redactSecrets("model-header-9876543210")).toBe("[redacted]");
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
	it("registers endpoint provider keys and header values at registration", () => {
		const header = "endpoint-header-9876543210";
		const key = "endpoint-runtime-9876543210";
		vi.stubEnv("PROVIDER_VALUE", key);
		toProviderConfig({
			kind: "endpoint",
			baseUrl: "https://example.invalid",
			api: "openai-completions",
			headers: { "X-Custom": header },
			apiKeyEnv: "PROVIDER_VALUE",
			models: [],
		});
		expect(redactSecrets(header)).toBe("[redacted]");
		expect(redactSecrets(key)).toBe("[redacted]");
		vi.unstubAllEnvs();
	});
	it("keeps held text and thinking out of every stream snapshot", () => {
		const key = "snapshot-credential-9876543210";
		registerSecret(key);
		for (const kind of ["text", "thinking"] as const) {
			const redact = createEventRedactor();
			const prefix = key.slice(0, -1);
			const message = fauxAssistantMessage(kind === "text" ? prefix : [{ type: "thinking", thinking: prefix }]);
			const [event] = redact({
				type: "message_update",
				message,
				assistantMessageEvent: { type: `${kind}_delta`, contentIndex: 0, delta: prefix, partial: message },
			});
			expect(JSON.stringify(event)).not.toContain(prefix);
			if (event?.type !== "message_update") throw new Error("Expected stream update");
			if (event.assistantMessageEvent.type !== "text_delta" && event.assistantMessageEvent.type !== "thinking_delta")
				throw new Error("Expected delta");
			expect(event.assistantMessageEvent.partial.content[0]).toEqual(
				kind === "text" ? { type: "text", text: "" } : { type: "thinking", thinking: "" },
			);
			expect(JSON.stringify(message)).toContain(prefix);
		}
	});
	it("redacts split tool arguments and their cumulative snapshots", () => {
		const key = "tool-argument-credential-9876543210";
		registerSecret(key);
		const redact = createEventRedactor();
		const call = fauxToolCall("echo", { value: key });
		const message = fauxAssistantMessage([call]);
		const json = JSON.stringify(call.arguments);
		const split = json.indexOf(key) + key.length - 1;
		const events = [
			...redact({
				type: "message_update",
				message,
				assistantMessageEvent: {
					type: "toolcall_delta",
					contentIndex: 0,
					delta: json.slice(0, split),
					partial: message,
				},
			}),
			...redact({
				type: "message_update",
				message,
				assistantMessageEvent: {
					type: "toolcall_delta",
					contentIndex: 0,
					delta: json.slice(split),
					partial: message,
				},
			}),
			...redact({
				type: "message_update",
				message,
				assistantMessageEvent: { type: "toolcall_end", contentIndex: 0, toolCall: call, partial: message },
			}),
		];
		const deltas = events
			.flatMap((event) =>
				event.type === "message_update" && event.assistantMessageEvent.type === "toolcall_delta"
					? [event.assistantMessageEvent.delta]
					: [],
			)
			.join("");
		expect(JSON.parse(deltas)).toEqual({ value: "[redacted]" });
		expect(JSON.stringify(events)).not.toContain(key);
		expect(JSON.stringify(events[0])).not.toContain(key.slice(0, -1));
	});
	it("collects auth credential shapes and only matching environment names", () => {
		const dir = mkdtempSync(join(tmpdir(), "u13-unit."));
		try {
			writeFileSync(
				join(dir, "auth.json"),
				JSON.stringify({
					a: { type: "api_key", key: "auth-key-12345", env: { CUSTOM: "auth-env-12345" } },
					b: { type: "oauth", access: "access-123456", refresh: "refresh-12345", expires: 1 },
				}),
			);
			collectKnownSecrets(dir, {
				monkey: "env-key-123456",
				ToKeN: "env-token-12345",
				SECRET: "env-secret-12345",
				PASSWORD: "env-password-12345",
				NORMAL: "visible-123456",
				KEY: "tiny",
			});
			for (const value of [
				"auth-key-12345",
				"auth-env-12345",
				"access-123456",
				"refresh-12345",
				"env-key-123456",
				"env-token-12345",
				"env-secret-12345",
				"env-password-12345",
			])
				expect(redactSecrets(value)).toBe("[redacted]");
			expect(redactSecrets("visible-123456 tiny")).toBe("visible-123456 tiny");
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
