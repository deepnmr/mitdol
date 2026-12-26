// Exercise real persistence and model messages without disclosing credentials to sinks.
// vitest: isolated (registers process-wide secret canaries)
import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall, registerFauxProvider } from "@earendil-works/pi-ai/compat";
import { Type } from "typebox";
import { describe, expect, it, vi } from "vitest";
import { ENV_AGENT_DIR, getDebugLogPath } from "../../src/config.ts";
import { AuthStorage, ReadOnlyAuthStorage } from "../../src/core/auth-storage.ts";
import { recordCrash } from "../../src/core/crash-log.ts";
import { exportSessionToHtml } from "../../src/core/export-html/index.ts";
import { ModelRuntime } from "../../src/core/model-runtime.ts";
import { createAgentSession } from "../../src/core/sdk.ts";
import { serializeSessionBranch } from "../../src/core/session-export.ts";
import { SessionManager } from "../../src/core/session-manager.ts";
import { collectKnownSecrets, redactSecrets, registerSecret } from "../../src/layers/secrets.ts";
import { InteractiveMode } from "../../src/modes/interactive/interactive-mode.ts";
import { initTheme } from "../../src/modes/interactive/theme/theme.ts";
import { createJsonEventSerializer } from "../../src/modes/json-event.ts";
import { runPrintMode } from "../../src/modes/print-mode.ts";

describe("secret output boundaries", () => {
	it("registers in-memory OAuth and prompted credentials before persistence", async () => {
		const storage = AuthStorage.inMemory();
		const access = "runtime-access-9876543210";
		const refresh = "runtime-refresh-9876543210";
		await storage.modify("oauth", async () => ({ type: "oauth", access, refresh, expires: Date.now() + 60_000 }));
		expect(redactSecrets(access)).toBe("[redacted]");
		expect(redactSecrets(refresh)).toBe("[redacted]");
		const key = "prompted-api-key-9876543210";
		await storage.modify("prompt", async () => ({ type: "api_key", key }));
		expect(redactSecrets(key)).toBe("[redacted]");
	});
	it("registers resolved command and environment API keys", async () => {
		const key = "resolved-command-key-9876543210";
		const command = `!${JSON.stringify(process.execPath)} -e 'process.stdout.write("${key}")'`;
		const storage = AuthStorage.inMemory({
			command: { type: "api_key", key: command },
			env: { type: "api_key", key: "$REDACTION_RUNTIME_VALUE" },
		});
		vi.stubEnv("REDACTION_RUNTIME_VALUE", "resolved-environment-key-9876543210");
		try {
			expect((await storage.read("command"))?.type).toBe("api_key");
			expect(redactSecrets(key)).toBe("[redacted]");
			await storage.read("env");
			expect(redactSecrets("resolved-environment-key-9876543210")).toBe("[redacted]");
		} finally {
			vi.unstubAllEnvs();
		}
	});
	it("creates and repairs private crash and debug logs", () => {
		const dir = mkdtempSync(join(tmpdir(), "private-logs."));
		try {
			vi.stubEnv(ENV_AGENT_DIR, dir);
			const debug = Reflect.get(InteractiveMode.prototype, "handleDebugCommand") as (this: object) => void;
			const context = {
				ui: { terminal: { columns: 80, rows: 24 }, render: () => [], requestRender: () => {} },
				session: { messages: [] },
				chatContainer: { addChild: () => {} },
			};
			initTheme();
			for (let attempt = 0; attempt < 2; attempt++) {
				chmodSync(dir, 0o755);
				const crash = join(dir, "crashes.json");
				if (attempt) {
					chmodSync(crash, 0o644);
					chmodSync(getDebugLogPath(), 0o644);
				}
				expect(recordCrash({ kind: "fatal_error", error: new Error("test"), cwd: dir }, crash)).toBeDefined();
				debug.call(context);
				if (process.platform !== "win32") {
					expect(statSync(dir).mode & 0o777).toBe(0o700);
					expect(statSync(crash).mode & 0o777).toBe(0o600);
					expect(statSync(getDebugLogPath()).mode & 0o777).toBe(0o600);
				}
			}
		} finally {
			vi.unstubAllEnvs();
			rmSync(dir, { recursive: true, force: true });
		}
	});
	it("collects credentials read after an external file change and in read-only storage", async () => {
		const dir = mkdtempSync(join(tmpdir(), "auth-read."));
		try {
			const path = join(dir, "auth.json");
			const storage = AuthStorage.create(path);
			const key = "externally-written-secret-0123456789";
			writeFileSync(path, JSON.stringify({ provider: { type: "api_key", key } }));
			await storage.read("provider");
			expect(redactSecrets(key)).toBe("[redacted]");
			const readOnlyKey = "read-only-secret-0123456789";
			writeFileSync(path, JSON.stringify({ provider: { type: "api_key", key: readOnlyKey } }));
			await new ReadOnlyAuthStorage(path).read("provider");
			expect(redactSecrets(readOnlyKey)).toBe("[redacted]");
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
	it("redacts the JSONL session export", () => {
		const key = "jsonl-export-canary-7f3a91c2d4";
		registerSecret(key);
		const dir = mkdtempSync(join(tmpdir(), "secrets-jsonl-"));
		try {
			const manager = SessionManager.inMemory(dir);
			manager.appendCustomEntry("note", { text: `the key is ${key}`, [key]: "as a key" });
			const text = serializeSessionBranch(manager);
			expect(text).not.toContain(key);
			expect(text).toContain("[redacted]");
			for (const line of text.trim().split("\n")) expect(() => JSON.parse(line)).not.toThrow();
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("redacts plain text print output", async () => {
		const key = "print-output-secret-0123456789";
		registerSecret(key);
		const write = vi.spyOn(process.stdout, "write").mockImplementation(((
			_chunk: string | Uint8Array,
			callback?: (error?: Error | null) => void,
		) => {
			callback?.();
			return true;
		}) as typeof process.stdout.write);
		try {
			const runtime = {
				session: {
					state: { messages: [fauxAssistantMessage(key)] },
					subscribe: () => () => {},
					bindExtensions: async () => {},
				},
				setRebindSession: () => {},
				dispose: async () => {},
			};
			expect(await runPrintMode(runtime as unknown as Parameters<typeof runPrintMode>[0], { mode: "text" })).toBe(0);
			expect(write.mock.calls.map(([chunk]) => String(chunk)).join("")).toBe("[redacted]\n");
		} finally {
			write.mockRestore();
		}
	});
	it("redacts export input before custom HTML escaping and base64 embedding", async () => {
		const dir = mkdtempSync(join(tmpdir(), "escaped-export."));
		const key = 'html-secret-"\\\n-한글-9876543210';
		registerSecret(key);
		const escapeHtml = (text: string) =>
			text.replaceAll('"', "&quot;").replaceAll("\\", "&#92;").replaceAll("\n", "&#10;");
		try {
			initTheme();
			const sm = SessionManager.create(dir, join(dir, "sessions"));
			sm.appendMessage(fauxAssistantMessage([fauxToolCall("custom", { value: key })]));
			const file = await exportSessionToHtml(sm, undefined, {
				outputPath: join(dir, "export.html"),
				toolRenderer: {
					renderCall: (_id, _name, args) => escapeHtml(JSON.stringify(args)),
					renderResult: () => undefined,
				},
			});
			const html = readFileSync(file, "utf8");
			const encoded = /<script id="session-data" type="application\/json">([A-Za-z0-9+/=]+)<\/script>/.exec(
				html,
			)?.[1];
			expect(encoded).toBeDefined();
			const decoded = Buffer.from(encoded!, "base64").toString("utf8");
			expect(() => JSON.parse(decoded)).not.toThrow();
			expect(Object.values(JSON.parse(decoded).renderedTools)).toEqual([
				{ callHtml: escapeHtml(JSON.stringify({ value: "[redacted]" })) },
			]);
			for (const value of [key, JSON.stringify(key).slice(1, -1), escapeHtml(JSON.stringify({ value: key }))]) {
				expect(html).not.toContain(value);
				expect(decoded).not.toContain(value);
			}
			expect(decoded).toContain("[redacted]");
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
	it("redacts split text and thinking deltas before JSON serialization", () => {
		const key = "delta-canary-0123456789abcdefghijklmnopqr";
		registerSecret(key);
		const serialize = createJsonEventSerializer();
		const message = fauxAssistantMessage(key);
		for (const kind of ["text", "thinking"] as const) {
			const lines = [
				serialize({
					type: "message_update",
					message,
					assistantMessageEvent: {
						type: `${kind}_delta`,
						contentIndex: 0,
						delta: key.slice(0, 17),
						partial: message,
					},
				}),
				serialize({
					type: "message_update",
					message,
					assistantMessageEvent: {
						type: `${kind}_delta`,
						contentIndex: 0,
						delta: key.slice(17),
						partial: message,
					},
				}),
				serialize({
					type: "message_update",
					message,
					assistantMessageEvent: { type: `${kind}_end`, contentIndex: 0, content: key, partial: message },
				}),
			]
				.join("")
				.trim()
				.split("\n")
				.map((line) => JSON.parse(line));
			const deltas = lines
				.filter((line) => line.assistantMessageEvent.type === `${kind}_delta`)
				.map((line) => line.assistantMessageEvent.delta)
				.join("");
			expect(deltas).toBe("[redacted]");
			expect(JSON.stringify(lines)).not.toContain(key);
		}
	});
	it("redacts five sinks while keeping real session messages unchanged", async () => {
		const dir = mkdtempSync(join(tmpdir(), "u13-sinks."));
		const canary = "canary-0123456789abcdefghijklmnopqrstuvw";
		expect(canary).toHaveLength(40);
		const faux = registerFauxProvider();
		let dispose: (() => Promise<void>) | undefined;
		try {
			vi.stubEnv(ENV_AGENT_DIR, dir);
			vi.stubEnv("U13_SECRET", canary);
			writeFileSync(
				join(dir, "auth.json"),
				JSON.stringify({ [faux.getModel().provider]: { type: "api_key", key: canary } }),
			);
			collectKnownSecrets(dir, process.env);
			faux.setResponses([
				fauxAssistantMessage([fauxToolCall("echo", {})], { stopReason: "toolUse" }),
				fauxAssistantMessage(canary),
			]);
			const modelRuntime = await ModelRuntime.create({
				credentials: AuthStorage.create(join(dir, "auth.json")),
				modelsPath: join(dir, "models.json"),
			});
			const model = faux.getModel();
			modelRuntime.registerProvider(model.provider, {
				baseUrl: model.baseUrl,
				api: model.api,
				models: [
					{
						id: model.id,
						name: model.name,
						api: model.api,
						reasoning: model.reasoning,
						input: model.input,
						cost: model.cost,
						contextWindow: model.contextWindow,
						maxTokens: model.maxTokens,
						baseUrl: model.baseUrl,
					},
				],
			});
			const sm = SessionManager.create(dir, join(dir, "sessions"));
			const { session } = await createAgentSession({
				cwd: dir,
				agentDir: dir,
				modelRuntime,
				model,
				sessionManager: sm,
				noTools: "builtin",
				customTools: [
					{
						name: "echo",
						label: "Echo",
						description: "Return a test credential",
						parameters: Type.Object({}),
						execute: async () => ({ content: [{ type: "text", text: canary }], details: {} }),
					},
				],
			});
			dispose = async () => {
				await session.dispose();
			};
			const lines: string[] = [];
			const serializeJsonEvent = createJsonEventSerializer();
			session.subscribe((event) => lines.push(serializeJsonEvent(event)));
			await session.prompt("Return the configured response");
			const toolResult = session.messages.find((message) => message.role === "toolResult");
			expect(JSON.stringify(toolResult)).toContain(canary);
			expect(JSON.stringify(session.messages)).toContain(canary);
			expect(JSON.stringify(sm.getEntries())).toContain(canary);
			const sessionFile = sm.getSessionFile()!;
			expect(readFileSync(sessionFile, "utf8")).not.toContain(canary);
			expect(SessionManager.open(sessionFile).getEntries().length).toBe(sm.getEntries().length);
			initTheme();
			const escapedSecret = 'escaped-secret-"\\\n-한글-0123456789';
			registerSecret(escapedSecret);
			sm.appendMessage({ role: "user", content: escapedSecret, timestamp: Date.now() });
			const htmlPath = await exportSessionToHtml(sm, undefined, { outputPath: join(dir, "export.html") });
			const html = readFileSync(htmlPath, "utf8");
			expect(html).not.toContain(canary);
			const encoded = /<script id="session-data" type="application\/json">([A-Za-z0-9+/=]+)<\/script>/.exec(
				html,
			)?.[1];
			expect(encoded).toBeDefined();
			expect(Buffer.from(encoded!, "base64").toString("utf8")).not.toContain(canary);
			expect(JSON.stringify(JSON.parse(Buffer.from(encoded!, "base64").toString("utf8")))).not.toContain(
				JSON.stringify(escapedSecret).slice(1, -1),
			);
			const debug = Reflect.get(InteractiveMode.prototype, "handleDebugCommand") as (this: object) => void;
			debug.call({
				ui: { terminal: { columns: 80, rows: 24 }, render: () => [canary, escapedSecret], requestRender: () => {} },
				session: { messages: [toolResult, ...session.messages] },
				chatContainer: { addChild: () => {} },
			});
			expect(readFileSync(getDebugLogPath(), "utf8")).not.toContain(canary);
			expect(readFileSync(getDebugLogPath(), "utf8")).not.toContain(JSON.stringify(escapedSecret).slice(1, -1));
			const crashPath = join(dir, "crashes.json");
			expect(recordCrash({ kind: "fatal_error", error: new Error(canary), cwd: dir }, crashPath)).toBeDefined();
			expect(readFileSync(crashPath, "utf8")).not.toContain(canary);
			expect(lines.join("")).not.toContain(canary);
			for (const line of lines.join("").trim().split("\n")) expect(() => JSON.parse(line)).not.toThrow();
			// Recollection after auth changes covers login/refresh without a restart.
			const fresh = "fresh-credential-0123456789";
			await AuthStorage.create(join(dir, "auth.json")).modify("fresh", async () => ({
				type: "api_key",
				key: fresh,
			}));
			sm.appendMessage({ role: "user", content: fresh, timestamp: Date.now() });
			expect(readFileSync(sessionFile, "utf8")).not.toContain(fresh);
		} finally {
			await dispose?.();
			faux.unregister();
			vi.unstubAllEnvs();
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
