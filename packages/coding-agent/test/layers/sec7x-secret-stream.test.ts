// Encoded credentials stay hidden across stream chunks, and deeply nested data cannot break the redactor.
// vitest: isolated (registers process-wide test values)
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, expect, it } from "vitest";
import { SessionManager } from "../../src/core/session-manager.ts";
import { createStreamRedactor, redactSecrets, redactValue, registerSecret } from "../../src/layers/secrets.ts";
import { createJsonEventSerializer } from "../../src/modes/json-event.ts";

const secret = "stream-credential-0123456789";
beforeAll(() => registerSecret(secret));

function stream(chunks: Iterable<string>): string {
	const redactor = createStreamRedactor();
	let output = "";
	for (const chunk of chunks) output += redactor.push(chunk);
	return output + redactor.flush();
}

it.each(["base64", "base64url"] as const)("179-3 hides a login encoded as %s at every split position", (encoding) => {
	const encoded = Buffer.from(`u:${secret}`).toString(encoding);
	expect(stream(encoded)).toBe("[redacted]");
	for (let index = 0; index <= encoded.length; index++) {
		expect.soft(stream([encoded.slice(0, index), encoded.slice(index)]), String(index)).toBe("[redacted]");
	}
	// Followed by enough text to push the encoded login out of the held part, character by character.
	const tail = " ordinary text".repeat(20);
	expect(stream(`Basic ${encoded}${tail}`)).toBe(`Basic [redacted]${tail}`);
});

it("179-3 hides a login anywhere in a long unbroken encoded run", () => {
	for (const position of [0, 1, 2, 100, 301, 1000]) {
		const encoded = Buffer.from(`${"x".repeat(position)}:${secret}:${"y".repeat(700)}`).toString("base64");
		for (const size of [1, 7, 64, 5000]) {
			const chunks = Array.from({ length: Math.ceil(encoded.length / size) }, (_, i) =>
				encoded.slice(i * size, (i + 1) * size),
			);
			const output = stream(chunks);
			expect.soft(Buffer.from(output, "base64").toString(), `${position}/${size}`).not.toContain(secret);
			expect.soft(output, `${position}/${size}`).toContain("[redacted]");
		}
	}
});

it("179-3 releases ordinary long words unchanged and does not hold a long run back", () => {
	const words = `${"ordinary".repeat(40)} and ${"w".repeat(3000)}`;
	expect(stream(words)).toBe(words);
	const redactor = createStreamRedactor();
	expect(redactor.push("w".repeat(3000)).length).toBeGreaterThan(2000);
});

it("179-3 hides an encoded login in streamed JSON events", () => {
	const encoded = Buffer.from(`u:${secret}`).toString("base64");
	const serialize = createJsonEventSerializer();
	const message = {
		role: "assistant",
		content: [{ type: "text", text: encoded }],
	} as unknown as Extract<Parameters<typeof serialize>[0], { type: "message_update" }>["message"];
	const updates = [
		...[...encoded].map((delta) => ({ type: "text_delta", contentIndex: 0, delta, partial: message })),
		{ type: "text_end", contentIndex: 0, content: encoded, partial: message },
	];
	const lines = updates.map((assistantMessageEvent) =>
		serialize({ type: "message_update", message, assistantMessageEvent } as Parameters<typeof serialize>[0]),
	);
	const deltas = lines
		.join("")
		.trim()
		.split("\n")
		.map((line) => JSON.parse(line).assistantMessageEvent.delta ?? "")
		.join("");
	expect(deltas).toBe("[redacted]");
});

const nested = (depth: number): unknown => {
	let value: unknown = secret;
	for (let pair = 0; pair < Math.floor(depth / 2); pair++) value = [{ value }];
	return depth % 2 === 0 ? value : { value };
};

it("181-2 5b leaves a marker that says data was left out and why, and keeps ordinary nesting", () => {
	const output = JSON.stringify(redactValue(nested(5000)));
	expect(output).toContain("[omitted: data nested deeper than 500 levels was left out of this copy]");
	expect(output).not.toContain(secret);
	expect(JSON.stringify(redactValue(nested(100)))).toBe(
		JSON.stringify(nested(100)).replace(secret, redactSecrets(secret)),
	);
});

it("181-2 5b shows the loss in the session file when an entry holds deeply nested data", () => {
	const dir = mkdtempSync(join(tmpdir(), "deep-session-"));
	try {
		const manager = SessionManager.create(dir, dir);
		manager.appendMessage({ role: "user", content: "start", timestamp: 1 });
		const data = nested(5000);
		manager.appendCustomEntry("deep", data);
		const text = readFileSync(manager.getSessionFile()!, "utf8");
		expect(text).toContain("[omitted: data nested deeper than 500 levels was left out of this copy]");
		expect(text).not.toContain(secret);
		expect(SessionManager.open(manager.getSessionFile()!).getEntries()).toHaveLength(2);
		expect(manager.getEntries()[1]).toMatchObject({ data });
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
