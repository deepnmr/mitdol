// Round five redaction regressions at registration, event, and stream boundaries.
// vitest: isolated (the secret set is module state)
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/compat";
import { expect, it } from "vitest";
import {
	collectKnownSecrets,
	createEventRedactor,
	createStreamRedactor,
	redactJsonLine,
	redactRenderedLines,
	redactSecrets,
	redactValue,
	registerSecret,
} from "../../src/layers/secrets.ts";

it("registers malformed Unicode without interrupting later registrations", () => {
	const secret = ["malformed", "\ud800", "example"].join("-");
	redactSecrets("prime");
	expect(() => registerSecret(secret)).not.toThrow();
	expect(redactSecrets(secret)).toBe("[redacted]");
	const later = ["later", "unicode", "example"].join("-");
	registerSecret(later);
	expect(redactSecrets(later)).toBe("[redacted]");
});

it("extracts URL credentials without registering ordinary locations", () => {
	const password = ["url", "password", "example"].join("-");
	const token = ["url", "query", "example"].join("-");
	const userinfo = ["url", "userinfo", "example"].join("-");
	const dir = mkdtempSync(join(tmpdir(), "url-credentials-"));
	try {
		collectKnownSecrets(dir, {
			SERVICE_URL: `https://user:${password}@example.invalid/x?token=${token}`,
			OTHER: `https://${userinfo}@example.invalid/y`,
			KEY_FILE: "/home/u/.ssh/id",
			SHORT_URL: "https://example.invalid/?token=abc",
		});
		expect(redactSecrets(`https://user:${password}@example.invalid/x?token=${token}`)).toBe(
			"https://user:[redacted]@example.invalid/x?token=[redacted]",
		);
		expect(redactSecrets(userinfo)).toBe("[redacted]");
		expect(redactSecrets("/home/u/.ssh/id")).toBe("/home/u/.ssh/id");
		expect(redactSecrets("abc")).toBe("abc");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

it("redacts non-update events without altering their source", () => {
	const secret = ["event", "boundary", "example"].join("-");
	registerSecret(secret);
	const message = fauxAssistantMessage(secret);
	const event = { type: "message_end", message } as const;
	expect(JSON.stringify(createEventRedactor()(event))).not.toContain(secret);
	expect(JSON.stringify(event)).toContain(secret);
});

it("normalizes split JSON Unicode escapes while streaming tool arguments", () => {
	const secret = ["unicode", "\ud83d\ude80", '"\\', "example"].join("-");
	registerSecret(secret);
	const json = JSON.stringify({ value: secret }).replace(
		/[a-z\ud800-\udfff]/g,
		(char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`,
	);
	const message = fauxAssistantMessage([fauxToolCall("echo", { value: secret })]);
	for (let first = 1; first < json.length; first++) {
		for (const second of [first, Math.min(json.length, first + 3)]) {
			const redact = createEventRedactor();
			const events = [json.slice(0, first), json.slice(first, second), json.slice(second)].flatMap((delta) =>
				redact({
					type: "message_update",
					message,
					assistantMessageEvent: { type: "toolcall_delta", contentIndex: 0, delta, partial: message },
				}),
			);
			events.push(
				...redact({
					type: "message_update",
					message,
					assistantMessageEvent: {
						type: "toolcall_end",
						contentIndex: 0,
						toolCall: fauxToolCall("echo", { value: secret }),
						partial: message,
					},
				}),
			);
			const output = events
				.flatMap((event) =>
					event.type === "message_update" && event.assistantMessageEvent.type === "toolcall_delta"
						? [event.assistantMessageEvent.delta]
						: [],
				)
				.join("");
			expect(JSON.parse(output)).toEqual({ value: "[redacted]" });
		}
	}
});

it("redacts CRLF versions of multiline credentials without registering common lines", () => {
	const secret = ["begin example", "multiline content example", "end example"].join("\n");
	registerSecret(secret);
	expect(redactSecrets(secret.replaceAll("\n", "\r\n"))).toBe("[redacted]");
	expect(redactSecrets("begin example")).toBe("begin example");
});

it("redacts structural-looking keys in tool payload containers", () => {
	const secret = ["payload", "identity", "example"].join("-");
	registerSecret(secret);
	for (const field of ["args", "result", "partialResult", "arguments", "input", "details", "data"]) {
		expect(
			redactValue({ type: "tool_execution_end", id: secret, [field]: { id: secret, nested: { type: secret } } }),
		).toEqual({
			type: "tool_execution_end",
			id: secret,
			[field]: { id: "[redacted]", nested: { type: "[redacted]" } },
		});
	}
	expect(redactValue({ type: "response", result: { entries: [{ id: secret, parentId: secret }] } })).toEqual({
		type: "response",
		result: { entries: [{ id: secret, parentId: secret }] },
	});
});

it("preserves every structural identity field and ignores short credentials", () => {
	const secret = ["protocol", "identity", "example"].join("-");
	registerSecret(secret);
	const fields = ["type", "id", "parentId", "parentSession", "timestamp", "role", "toolCallId", "parentToolCallId"];
	const record = Object.fromEntries(fields.map((field) => [field, secret]));
	expect(redactValue(record)).toEqual(record);
	registerSecret("seven77");
	expect(redactSecrets("seven77")).toBe("seven77");
});

it("rejects invalid JSON records and preserves numeric protocol values", () => {
	expect(() => redactJsonLine("broken JSON")).toThrow();
	const digits = ["98765", "432109"].join("");
	registerSecret(digits);
	expect(JSON.parse(redactJsonLine(JSON.stringify({ timestamp: Number(digits), input: Number(digits) })))).toEqual({
		timestamp: Number(digits),
		input: Number(digits),
	});
});

it("releases ordinary tool argument deltas before the block ends", () => {
	const redact = createEventRedactor();
	const message = fauxAssistantMessage([fauxToolCall("echo", {})]);
	const events = redact({
		type: "message_update",
		message,
		assistantMessageEvent: {
			type: "toolcall_delta",
			contentIndex: 0,
			delta: JSON.stringify({ text: "ordinary content ".repeat(100) }),
			partial: message,
		},
	});
	expect(
		events.some(
			(event) =>
				event.type === "message_update" &&
				event.assistantMessageEvent.type === "toolcall_delta" &&
				event.assistantMessageEvent.delta.length > 0,
		),
	).toBe(true);
});

it("flushes every incomplete JSON escape without losing characters", () => {
	for (const suffix of ["\\", "\\u00", "\\ud800"]) {
		const redact = createEventRedactor();
		const message = fauxAssistantMessage([fauxToolCall("echo", {})]);
		const input = `{"value":"ordinary ${suffix}`;
		const events = [
			...redact({
				type: "message_update",
				message,
				assistantMessageEvent: { type: "toolcall_delta", contentIndex: 0, delta: input, partial: message },
			}),
			...redact({
				type: "message_update",
				message,
				assistantMessageEvent: {
					type: "toolcall_end",
					contentIndex: 0,
					toolCall: fauxToolCall("echo", {}),
					partial: message,
				},
			}),
		];
		expect(
			events
				.flatMap((event) =>
					event.type === "message_update" && event.assistantMessageEvent.type === "toolcall_delta"
						? [event.assistantMessageEvent.delta]
						: [],
				)
				.join(""),
		).toBe(input);
	}
});

it("renders split secrets without increasing line lengths", () => {
	const secret = ["render", "example"].join("-");
	registerSecret(secret);
	const lines = [`1234567${secret.slice(0, 2)}`, secret.slice(2)];
	const result = redactRenderedLines(lines);
	expect(result.every((line, index) => line.length <= lines[index].length)).toBe(true);
	expect(result.join("")).not.toContain(secret);
});

it("redacts a five MiB stream with two hundred credentials within five seconds", () => {
	for (let i = 0; i < 200; i++) registerSecret(["performance", "example", String(i).padStart(4, "0")].join("-"));
	const stream = createStreamRedactor();
	const chunk = "ordinary output ".repeat(4096);
	let length = 0;
	const start = performance.now();
	for (let i = 0; i < 80; i++) length += stream.push(chunk).length;
	length += stream.flush().length;
	expect(length).toBe(chunk.length * 80);
	expect(performance.now() - start).toBeLessThan(5000);
});
