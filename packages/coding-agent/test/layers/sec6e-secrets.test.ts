// Check startup credential collection through real bash, scripted model, JSON and session boundaries.
// vitest: isolated (registers process-wide test values)
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/compat";
import { expect, it, vi } from "vitest";
import { ENV_AGENT_DIR } from "../../src/config.ts";
import { AuthStorage } from "../../src/core/auth-storage.ts";
import { ModelRuntime } from "../../src/core/model-runtime.ts";
import { createAgentSession } from "../../src/core/sdk.ts";
import { SessionManager } from "../../src/core/session-manager.ts";
import type { LayerScriptedRequest } from "../../src/layers/api-types.ts";
import { toProviderConfig } from "../../src/layers/scripted-provider.ts";
import {
	collectCredentialText,
	collectKnownSecrets,
	createEventRedactor,
	isSensitiveVariable,
	redactSecrets,
	redactValue,
	registerSecret,
	secretCount,
} from "../../src/layers/secrets.ts";
import { createJsonEventSerializer } from "../../src/modes/json-event.ts";

const pair = (left: string, right: string) => [left, right].join(":");

it("203-1 redacts registered secrets used as arbitrary object identifiers", () => {
	const secret = ["untrusted", "identifier", "example"].join("-");
	registerSecret(secret);
	// Generic tool and provider data has no proof that an id is engine-issued protocol metadata.
	const result = redactValue({ id: secret });
	expect(result.id).toBe("[redacted]");
	const outside = { type: "message", id: secret, parentId: secret };
	for (const payload of [
		{ customType: "outside", id: secret },
		{ type: "unknown", parentId: null, id: secret },
		{ type: "layer_event", data: outside },
		{ type: "tool_execution_end", result: { items: [outside] } },
		{ type: "response", result: { id: secret } },
		{ role: "toolResult", content: [{ id: secret, type: "text", text: secret }] },
		{ type: "custom", payload: outside },
		{ records: [{ id: secret }] },
	])
		expect(JSON.stringify(redactValue(payload))).not.toContain(secret);
});

it("preserves a colliding request, message and tool call id only at protocol positions", () => {
	const id = ["protocol", "collision", "example"].join("-");
	registerSecret(id);
	const message = { role: "assistant", content: [{ type: "toolCall", id, name: "echo", arguments: { id } }] };
	const entry = { type: "message", id, parentId: id, message };
	const response = { type: "response", command: "get_entries", id, data: { entries: [entry] } };
	const masked = redactValue(response);
	expect(masked.id).toBe(id);
	expect(masked.data.entries[0]).toMatchObject({
		id,
		parentId: id,
		message: { content: [{ id, arguments: { id: "[redacted]" } }] },
	});
	expect(redactValue({ type: "extension_ui_request", id, title: id })).toMatchObject({ id, title: "[redacted]" });
	expect(
		redactValue({ type: "message_update", assistantMessageEvent: { type: "toolcall_start", id } })
			.assistantMessageEvent.id,
	).toBe(id);
	expect(redactValue({ role: "toolResult", toolCallId: id, details: { id } })).toMatchObject({
		toolCallId: id,
		details: { id: "[redacted]" },
	});
});

it("210-1 redacts high entropy multiline credential body lines in decorated output", () => {
	const body = ["aB9cD2eF5gH8", "jK1mN4pQ7rS0", "tU3vW6xY9zA2"].join("");
	const header = ["-----BEGIN", "PRIVATE", "KEY-----"].join(" ");
	const footer = ["-----END", "PRIVATE", "KEY-----"].join(" ");
	const second = [...body].reverse().join("");
	const letters = ["aFqXyBnWkRtZ", "pUmJsGlMdVcE"].join("");
	registerSecret([header, body, second, letters, footer].join("\n"));
	for (const line of [body, second, letters]) {
		for (const output of [`12: ${line}`, `+${line}`, `-${line}`, `    ${line}`]) {
			expect(redactSecrets(output)).not.toContain(line);
		}
	}
	for (const marker of [header, footer]) expect(redactSecrets(marker)).toBe(marker);
});

it("bounds derived lines and leaves short or commonplace multiline text alone", () => {
	const before = secretCount();
	const ordinary = ["aB2dE4f", "example sentence", "A".repeat(64), "password", "abcdefgh"];
	const lines = Array.from({ length: 160 }, (_, index) => `m9R2xQ4z${index}eY`);
	registerSecret([...ordinary, ...lines].join("\r\n"));
	for (const line of ordinary) expect(redactSecrets(line)).toBe(line);
	expect(redactSecrets(lines[0])).toBe("[redacted]");
	expect(secretCount() - before).toBeLessThanOrEqual(129);
});

it("checks short and escaped credentials inside mixed base64", () => {
	const short = "q".repeat(8);
	const escaped = ["encoded", "sample"].join('"');
	registerSecret(short);
	registerSecret(escaped);
	for (const text of [`:${short}`, JSON.stringify({ escaped })]) {
		expect.soft(redactSecrets(Buffer.from(text).toString("base64url"))).toBe("[redacted]");
	}
});

it("drops provider argument buffers and normalizes split escaped slashes", () => {
	const value = ["slash", "example"].join("/");
	registerSecret(value);
	const json = JSON.stringify({ value }).replace("/", "\\/");
	const call = fauxToolCall("echo", { value });
	const message = fauxAssistantMessage([Object.assign(call, { partialJson: json, partialArgs: json })]);
	const redact = createEventRedactor();
	const events = [json.slice(0, json.indexOf("/")), json.slice(json.indexOf("/"))].flatMap((delta) =>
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
			assistantMessageEvent: { type: "toolcall_end", contentIndex: 0, toolCall: call, partial: message },
		}),
	);
	expect.soft(JSON.stringify(events)).not.toMatch(/partialJson|partialArgs/);
	const output = events
		.flatMap((event) =>
			event.type === "message_update" && event.assistantMessageEvent.type === "toolcall_delta"
				? [event.assistantMessageEvent.delta]
				: [],
		)
		.join("");
	expect(JSON.parse(output)).toEqual({ value: "[redacted]" });
});

it("recognizes credential IDs, URL fragments, webhooks and compound aliases without masking paths", () => {
	const dir = mkdtempSync(join(tmpdir(), "alias-unit-"));
	try {
		const names = [
			"VAULT_SECRET_ID",
			"TOKEN_ID",
			"SESSION_ID",
			"AUTHORIZATION",
			"Proxy-Authorization",
			"X-Amz-Signature",
			"x-auth",
			"sessionCookie",
			"sig",
			"MYSQL_PWD",
			"SMTP_PASS",
			"GPG_PASSPHRASE",
			"AZURE_STORAGE_CONNECTION_STRING",
		];
		const values = Object.fromEntries(names.map((name, i) => [name, `example-${i}-value`]));
		const fragment = "fragment-example";
		const session = "session-example";
		const webhook = "https://example.invalid/hooks/example-value";
		collectKnownSecrets(dir, {
			...values,
			SLACK_WEBHOOK_URL: webhook,
			LOCATION: `https://host/?session_id=${session}#access_token=${fragment}`,
		});
		for (const v of [...Object.values(values), webhook, session, fragment])
			expect.soft(redactSecrets(v), v).toBe("[redacted]");
		for (const name of ["PWD", "OLDPWD", "TERM_SESSION_ID", "SSH_AUTH_SOCK", "API_KEY_FILE", "TOKEN_URL"])
			expect(isSensitiveVariable(name)).toBe(false);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

it("collects embedded credentials without treating ordinary settings as secrets", () => {
	const [url, bearer, basic, flag, inline] = Array.from({ length: 5 }, (_, i) => `file-example-${i}`);
	const visible = {
		path: "visible-path",
		compat: "visible-compat",
		author: "visible-author",
		maxTokensField: ["max", "completion", "tokens"].join("_"),
	};
	collectCredentialText(
		JSON.stringify({
			...visible,
			url: `https://host/?api_key=${url}`,
			args: ["--api-key", flag, `--token=${inline}`],
			headers: { one: `Bearer ${bearer}`, two: `Basic ${basic}` },
		}),
	);
	for (const value of [url, bearer, basic, flag, inline]) expect.soft(redactSecrets(value)).toBe("[redacted]");
	for (const value of Object.values(visible)) expect.soft(redactSecrets(value)).toBe(value);
});

it("keeps encoded URL parts and decodes query credentials only once", () => {
	const dir = mkdtempSync(join(tmpdir(), "url-parts-"));
	try {
		const raw = "encoded%2fvalue";
		const query = "literal%2540percent+more";
		collectKnownSecrets(dir, { LOCATION: ` https://${pair("longUser", raw)}@host/?token=${query}` });
		for (const part of ["longUser", raw, decodeURIComponent(raw), query, "literal%40percent more"]) {
			expect.soft(redactSecrets(part)).toBe("[redacted]");
		}
		expect(redactSecrets("literal@percent more")).toBe("literal@percent more");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

it("masks colon values and URL credentials in scripted bash results, sessions and JSON", async () => {
	const dir = mkdtempSync(join(tmpdir(), "colon-sinks-"));
	const db = `database${"Fake".repeat(3)}`;
	const encoded = ["encode", "example"].join("%40");
	const password = `login${"Fake".repeat(3)}`;
	const query = `query${"Fake".repeat(3)}`;
	const location = `https://${pair("user", password)}@example.invalid/path?token=${query}`;
	const env = {
		API_KEY: pair("id", "secret"),
		BASIC_AUTH: pair("admin", "hunter2"),
		FAL_KEY: pair("abcd", "secret"),
		SERVICE_TOKEN: location,
		DATABASE_URL: `postgres://${pair("user", db)}@example.invalid/db`,
		OTHER_URL: `https://${pair("user", encoded)}@example.invalid/other`,
		PLAIN_SAMPLE: decodeURIComponent(encoded),
	};
	const names = Object.keys(env);
	const command = names.map((name) => `printf '%s=%s\\n' ${name} "$${name}"`).join("; ");
	const requests: LayerScriptedRequest[] = [];
	let runtime: ModelRuntime | undefined;
	let dispose: (() => Promise<void>) | undefined;
	try {
		vi.stubEnv(ENV_AGENT_DIR, dir);
		for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
		collectKnownSecrets(dir, process.env);
		runtime = await ModelRuntime.create({
			credentials: AuthStorage.inMemory(),
			modelsPath: join(dir, "models.json"),
		});
		runtime.registerProvider(
			"offline",
			toProviderConfig({
				kind: "scripted",
				models: [{ id: "local" }],
				respond(request) {
					requests.push(request);
					return request.turn === 0
						? { kind: "message", toolCalls: [{ name: "bash", arguments: { command } }] }
						: { kind: "message", text: "done" };
				},
			}),
		);
		const manager = SessionManager.create(dir, join(dir, "sessions"));
		const { session } = await createAgentSession({
			cwd: dir,
			agentDir: dir,
			model: runtime.getModel("offline", "local")!,
			modelRuntime: runtime,
			sessionManager: manager,
		});
		dispose = async () => session.dispose();
		const lines: string[] = [];
		const serialize = createJsonEventSerializer();
		session.subscribe((event) => lines.push(serialize(event)));
		await session.prompt("Print the test variables");
		const result = requests[1]?.toolResults[0];
		expect(result).toMatchObject({ toolName: "bash", isError: false });
		expect(requests[1].lastText).toBe(result?.text);
		const raw = JSON.stringify(session.messages.find((message) => message.role === "toolResult"));
		for (const [name, value] of Object.entries(env)) expect(raw).toContain(`${name}=${value}`);
		for (const [sink, output] of Object.entries({
			model: result!.text,
			session: readFileSync(manager.getSessionFile()!, "utf8"),
			json: lines.join(""),
		})) {
			for (const name of names) expect(output).toContain(`${name}=`);
			const originals = [...Object.values(env), db, encoded, password, query];
			expect
				.soft(
					originals.filter((value) => output.includes(value)),
					`${sink} leaked values`,
				)
				.toEqual([]);
		}
	} finally {
		await dispose?.();
		await runtime?.dispose();
		vi.unstubAllEnvs();
		rmSync(dir, { recursive: true, force: true });
	}
});

it("registers whole sensitive values independently of URL parsing and adds only real URL parts", () => {
	const dir = mkdtempSync(join(tmpdir(), "colon-unit-"));
	try {
		const user = "exampleUser";
		const password = ["example", "Pass"].join("");
		const query = "exampleQuery";
		const values = [
			pair("id", "secret"),
			pair("user", "pass@host"),
			`scheme://${pair(user, password)}@host/path?token=${query}`,
			"plain".repeat(4),
			pair("C", "\\path\\folder"),
			"opaque:thing?token=notAQuery",
			"file:///path?token=notAHost",
		];
		for (const value of values) collectKnownSecrets(dir, { TEST_KEY: value });
		collectKnownSecrets(dir, { SHORT_KEY: pair("C", "\\path"), LOCATION: `scheme://${pair("ab", "cd")}@host` });
		for (const value of [...values, user, password, query]) expect.soft(redactSecrets(value)).toBe("[redacted]");
		for (const value of ["notAQuery", "notAHost", "ab", "cd", pair("C", "\\path")]) {
			expect.soft(redactSecrets(value)).toBe(value);
		}
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
