// Credentials in the places where a review could not see the redaction.
// vitest: isolated (the secret set is module state)
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/compat";
import { expect, it } from "vitest";
import type { AgentSessionEvent } from "../../src/core/agent-session.ts";
import { SessionManager } from "../../src/core/session-manager.ts";
import { redactSecrets, registerSecret } from "../../src/layers/secrets.ts";
import { createJsonEventSerializer } from "../../src/modes/json-event.ts";
import { createHarness } from "../suite/harness.ts";

it("075-2 keeps the real folder and parent path of a fork whose paths contain a secret", () => {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), "sec7n-fork-")));
	try {
		const secret = "sec7n-folder-token-0123456789";
		registerSecret(secret);
		const source = SessionManager.create(dir, join(dir, secret, "source"));
		source.appendMessage({ role: "user", content: secret, timestamp: 1 });
		source.appendMessage(fauxAssistantMessage("answer"));
		const cwd = join(dir, secret, "project");
		const fork = SessionManager.forkFrom(source.getSessionFile()!, cwd, join(dir, "forks"));
		const text = readFileSync(fork.getSessionFile()!, "utf8");
		const [header, ...entries] = text.trim().split("\n");
		expect(JSON.parse(header!)).toMatchObject({ cwd, parentSession: source.getSessionFile() });
		expect(entries.join("\n")).not.toContain(secret);
		const resumed = SessionManager.open(fork.getSessionFile()!);
		expect(resumed.getCwd()).toBe(cwd);
		expect(resumed.getHeader()?.parentSession).toBe(source.getSessionFile());
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

it("175-1 redacts the error text and the signature of a malformed tool call on the wire and on disk", () => {
	const dir = mkdtempSync(join(tmpdir(), "sec7n-call-"));
	try {
		const secret = "sec7n-malformed-call-0123456789";
		registerSecret(secret);
		const toolCall = {
			...fauxToolCall("echo", {}),
			argumentsError: `Unexpected end of JSON input\n\nReceived arguments:\n{"token":"${secret}"`,
			thoughtSignature: `signature ${secret}`,
		};
		const message = fauxAssistantMessage([toolCall]);
		const serialize = createJsonEventSerializer();
		const events: AgentSessionEvent[] = [
			{ type: "message_start", message },
			{
				type: "message_update",
				message,
				assistantMessageEvent: { type: "toolcall_end", contentIndex: 0, toolCall, partial: message },
			},
			{ type: "message_end", message },
		];
		const session = SessionManager.create(dir, join(dir, "sessions"));
		session.appendMessage({ role: "user", content: "call it", timestamp: 1 });
		session.appendMessage(message);
		const stored = readFileSync(session.getSessionFile()!, "utf8");
		for (const output of [...events.map(serialize), stored]) {
			expect(output).not.toContain(secret);
			expect(output).toContain('"thoughtSignature":"signature [redacted]"');
			expect(output).toMatch(/"argumentsError":"Unexpected end[^,}]*\[redacted\]/);
		}
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

it.each([undefined, "steer", "followUp"] as const)(
	"176-1 keeps a split secret private when a message is sent during the text deltas (%s)",
	async (deliverAs) => {
		const secret = `sec7n-stream-${deliverAs}-${"0123456789".repeat(20)}`;
		registerSecret(secret);
		const harness = await createHarness();
		try {
			const serialize = createJsonEventSerializer();
			let output = "";
			let deltas = 0;
			const sent: Promise<void>[] = [];
			const order: string[] = [];
			harness.session.subscribe((event) => {
				output += serialize(event);
				switch (event.type) {
					case "message_start":
					case "message_end":
						order.push(`${event.type}:${event.message.role}`);
						return;
					case "message_update":
						if (event.assistantMessageEvent.type !== "text_delta") return;
						break;
					default:
						return;
				}
				order.push("delta");
				if (++deltas > 3) return;
				sent.push(
					harness.session.sendCustomMessage(
						{ customType: "outside", content: "arrived", display: true },
						deliverAs === undefined ? { triggerTurn: false } : { deliverAs },
					),
				);
			});
			harness.setResponses([
				fauxAssistantMessage(`before ${secret} after`),
				...Array.from({ length: 5 }, () => fauxAssistantMessage("next")),
			]);
			await harness.session.prompt("go");
			await Promise.all(sent);
			await harness.session.waitForIdle();
			expect(sent).toHaveLength(3);
			const first = order.indexOf("delta");
			const last = order.indexOf("message_end:assistant");
			expect(order.slice(first, last).every((step) => step === "delta")).toBe(true);
			const text = output
				.trim()
				.split("\n")
				.map((line) => JSON.parse(line))
				.filter((event) => event.assistantMessageEvent?.type === "text_delta")
				.map((event) => event.assistantMessageEvent.delta)
				.join("");
			expect(text.startsWith("before [redacted] after")).toBe(true);
			expect(output).not.toContain("0123456789");
			expect(output).toContain("arrived");
		} finally {
			harness.cleanup();
		}
	},
);

it("177-1 matches a streamed credential whose quotes, backslashes and line feeds are escaped either way", () => {
	const secret = 'sec7n"quoted\\back\nline\tend';
	registerSecret(secret);
	const short = JSON.stringify({ value: secret });
	const long = short.replace(/\\(["\\nt])/g, (_match, char: string) => {
		const code = { '"': '"', "\\": "\\", n: "\n", t: "\t" }[char]!.charCodeAt(0);
		return `\\u${code.toString(16).padStart(4, "0")}`;
	});
	expect(JSON.parse(long)).toEqual({ value: secret });
	expect(long).toContain("\\u0022");
	expect(long).toContain("\\u005c");
	const message = fauxAssistantMessage([fauxToolCall("echo", { value: secret })]);
	for (const json of [short, long]) {
		for (let split = 1; split < json.length; split++) {
			const serialize = createJsonEventSerializer();
			const update = (
				assistantMessageEvent: Extract<AgentSessionEvent, { type: "message_update" }>["assistantMessageEvent"],
			) => serialize({ type: "message_update", message, assistantMessageEvent });
			const output = [
				...[json.slice(0, split), json.slice(split)].map((delta) =>
					update({ type: "toolcall_delta", contentIndex: 0, delta, partial: message }),
				),
				update({
					type: "toolcall_end",
					contentIndex: 0,
					toolCall: fauxToolCall("echo", { value: secret }),
					partial: message,
				}),
			].join("");
			const streamed = output
				.trim()
				.split("\n")
				.map((line) => JSON.parse(line).assistantMessageEvent)
				.filter((event) => event.type === "toolcall_delta")
				.map((event) => event.delta)
				.join("");
			expect(JSON.parse(streamed)).toEqual({ value: "[redacted]" });
		}
	}
});

it("178-3 finds a secret behind a user name or before a line feed in base64", () => {
	for (const length of [18, 19, 20]) {
		const secret = `sec7n-${length}-abcdefghijkl`.padEnd(length, "z");
		registerSecret(secret);
		for (const text of [`user:${secret}`, `${secret}\n`, `me:${secret}\n`])
			for (const encoding of ["base64", "base64url"] as const)
				expect(redactSecrets(`_auth=${Buffer.from(text).toString(encoding)}`)).toBe("_auth=[redacted]");
	}
});
