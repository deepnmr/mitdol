import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Agent } from "@earendil-works/pi-agent-core";
import { fauxAssistantMessage, registerFauxProvider, streamSimple } from "@earendil-works/pi-ai/compat";
import { afterEach, describe, expect, it } from "vitest";
import { AgentSession } from "../../src/core/agent-session.ts";
import { AuthStorage } from "../../src/core/auth-storage.ts";
import type { ExtensionContext } from "../../src/core/extensions/types.ts";
import { SessionManager } from "../../src/core/session-manager.ts";
import { SettingsManager } from "../../src/core/settings-manager.ts";
import {
	classifyProviderFailure,
	createFallbackFeature,
	getModelFallback,
	parseFallbackModels,
} from "../../src/layers/fallback.ts";
import type { HostServices, LayerOutputRecord } from "../../src/layers/host-services.ts";
import { createInMemoryModelRegistry, getModelRuntime } from "../model-runtime-test-utils.ts";
import { createTestResourceLoader } from "../utilities.ts";

describe("request model fallback", () => {
	const cleanups: (() => void)[] = [];
	afterEach(() => {
		while (cleanups.length) cleanups.pop()?.();
	});
	async function setup(errors: string[], configured = true, retries = 0, install = true, missingPrimaryKey = false) {
		const dir = mkdtempSync(join(tmpdir(), "u11."));
		cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
		const providers = ["u11-primary", "u11-second", "u11-third"].map((provider) =>
			registerFauxProvider({ provider, api: provider, models: [{ id: "answer" }] }),
		);
		for (const provider of providers) cleanups.push(provider.unregister);
		const auth = AuthStorage.inMemory();
		const registry = await createInMemoryModelRegistry(auth);
		for (const [index, provider] of providers.entries()) {
			const model = provider.getModel();
			if (!missingPrimaryKey || index !== 0)
				await auth.modify(model.provider, async () => ({ type: "api_key", key: "test" }));
			registry.registerProvider(model.provider, { baseUrl: model.baseUrl, api: model.api, models: [{ ...model }] });
			provider.setResponses(
				Array.from({ length: 10 }, () =>
					errors[index]
						? fauxAssistantMessage([], { stopReason: "error", errorMessage: errors[index] })
						: fauxAssistantMessage("answer"),
				),
			);
		}
		const manager = SessionManager.inMemory(dir);
		const settings = SettingsManager.create(dir, dir);
		settings.applyOverrides({
			retry: { enabled: true, maxRetries: retries, baseDelayMs: 0, maxAgentDelayMs: 0 },
			compaction: { enabled: false },
		});
		const session = new AgentSession({
			agent: new Agent({
				initialState: { model: providers[0]!.getModel(), tools: [] },
				getApiKey: (provider) => {
					if (missingPrimaryKey && provider === "u11-primary")
						throw new Error('No API key found for provider "u11-primary"');
					return "test";
				},
				streamFn: streamSimple,
			}),
			sessionManager: manager,
			settingsManager: settings,
			cwd: dir,
			modelRuntime: getModelRuntime(registry),
			resourceLoader: createTestResourceLoader(),
		});
		cleanups.push(() => session.dispose());
		const output: LayerOutputRecord[] = [];
		const context = { sessionManager: manager, modelRegistry: registry } as unknown as ExtensionContext;
		const host = {
			settings: {
				section: () =>
					configured
						? providers.slice(1).map((provider) => ({ provider: provider.getModel().provider, id: "answer" }))
						: [],
			},
			pi: {
				appendEntry: (type: string, data: unknown) => {
					manager.appendCustomEntry(type, data);
				},
			},
			onSessionStart: (listener: (ctx: ExtensionContext) => void) => listener(context),
			onSessionShutdown: () => {},
			emitOutput: (record: LayerOutputRecord) => output.push(record),
		} as unknown as HostServices;
		const feature = install ? createFallbackFeature(host) : undefined;
		if (feature) cleanups.push(feature.dispose);
		return { session, manager, providers, output, feature };
	}

	it.each([
		["600", "u11-second", []],
		["200", undefined, [200_000]],
	])("a server that asks to wait %s seconds", async (retryAfter, answeredBy, expectedDelays) => {
		const { session, providers } = await setup(["429 slow down"], true, 3);
		const delays: number[] = [];
		session.subscribe((event) => {
			if (event.type !== "auto_retry_start") return;
			delays.push(Math.round(event.delayMs / 1000) * 1000);
			queueMicrotask(() => void session.abort());
		});
		providers[0]!.setResponses([
			async (_context, options, _state, model) => {
				await options?.onResponse?.({ status: 429, headers: { "retry-after": retryAfter } }, model);
				return fauxAssistantMessage([], { stopReason: "error", errorMessage: "429 slow down" });
			},
		]);

		await session.prompt("question");

		// Five minutes are waited for; a longer wait goes to the next model at once.
		expect(delays).toEqual(expectedDelays);
		const last = session.messages.at(-1);
		expect(last?.role === "assistant" && last.stopReason === "stop" ? last.provider : undefined).toBe(answeredBy);
	});

	it("drops invalid settings and reports their indexes", () => {
		const parsed = parseFallbackModels([null, { provider: "p", id: "m" }, { provider: "", id: 2 }]);
		expect(parsed.models).toEqual([{ provider: "p", id: "m" }]);
		expect(parsed.problems).toHaveLength(2);
		expect(parseFallbackModels({}).problems).toHaveLength(1);
	});

	it.each([
		["503 Service unavailable", "server_error"],
		["anthropic API error (501): failed", "server_error"],
		["429 Too many requests", "rate_limit"],
		["GoUsageLimitError", "rate_limit"],
		["FreeUsageLimitError", "rate_limit"],
		["insufficient_quota", "rate_limit"],
		["Throttling error: Too many tokens", "rate_limit"],
		["ResourceExhausted", "rate_limit"],
		["401 invalid_api_key", "auth"],
		// 403 can be a policy decision of a gateway: the conversation must not be resent elsewhere.
		["403 Forbidden", undefined],
		["403 request blocked by content policy", undefined],
		["Your request was rejected by the safety system", undefined],
		["402 Payment required", undefined],
		["503 upstream: Billing Scope unavailable", "server_error"],
		['{"type":"server_error","code":"workspace_billing_scope_unavailable"}', "server_error"],
		["429 check your plan and billing details", undefined],
		["Billing hard limit has been reached", undefined],
		["400 max 512 tokens exceeded for this field", undefined],
		["HTTP 502 from upstream", "server_error"],
		["request failed with status code 401", "auth"],
		["No API key found for provider", "auth"],
		["Authentication failed", "auth"],
		["connect ECONNREFUSED", "connection"],
		["getaddrinfo ENOTFOUND", "connection"],
		["read ECONNRESET", "connection"],
		["fetch failed", "connection"],
		["Request timed out", "connection"],
		["400 invalid request", undefined],
		["prompt is too long: 200001 tokens > 200000 maximum", undefined],
		['404 {"error":{"code":"model_not_found","message":"gone"}}', "model_not_found"],
		[
			'404: {"message":"The requested model is not available from the provider.","type":"upstream_error"}',
			"model_not_found",
		],
		[
			'400: {"message":"The requested model is not available from the provider.","code":"model_not_found"}',
			"model_not_found",
		],
		['404 {"type":"error","error":{"type":"not_found_error","message":"model: claude-old"}}', "model_not_found"],
		["404 The model `gpt-old` does not exist or you do not have access to it.", "model_not_found"],
		["models/gemini-old is not found for API version v1", "model_not_found"],
		["400 The 'gpt-old' model is not supported when using Codex with a ChatGPT account.", "model_not_found"],
		["unknown provider for model x", "model_not_found"],
		["404 page not found", undefined],
		['404 {"error":{"type":"not_found_error","message":"file: abc"}}', undefined],
		["400 Image input for this model is not supported", undefined],
		["403 model_not_found", undefined],
		["404 model_not_found: blocked by content policy", undefined],
	])("classifies %s", (text, expected) => {
		expect(classifyProviderFailure(fauxAssistantMessage([], { stopReason: "error", errorMessage: text }))).toBe(
			expected,
		);
	});

	it.each([
		["503 Service unavailable", "server_error"],
		["429 Too many requests", "rate_limit"],
		["401 invalid_api_key", "auth"],
		["connect ECONNREFUSED", "connection"],
		["404 model_not_found", "model_not_found"],
	])("recovers %s and restores the selection", async (error, reason) => {
		const { session, providers, manager, output, feature } = await setup([error]);
		const switches: unknown[] = [];
		const answers: unknown[] = [];
		session.subscribe((event) => {
			if (event.type === "message_end" && event.message.role === "assistant" && event.message.stopReason === "stop")
				answers.push({ provider: event.message.provider, model: event.message.model });
		});
		if (feature === undefined) throw new Error("the fallback feature was not installed");
		cleanups.push(feature.subscribe((record) => switches.push(record)));
		await session.prompt("first");
		expect(output).toHaveLength(1);
		expect(output[0]).toMatchObject({
			type: "model_fallback",
			from: { provider: "u11-primary", id: "answer" },
			to: { provider: "u11-second", id: "answer" },
			reason,
		});
		expect(switches).toEqual(output);
		expect(
			manager.getEntries().filter((entry) => entry.type === "custom" && entry.customType === "model_fallback"),
		).toHaveLength(1);
		const answer = session.messages.at(-1);
		expect(answer).toMatchObject({ role: "assistant", provider: "u11-second", model: "answer", stopReason: "stop" });
		expect(session.model?.provider).toBe("u11-primary");
		expect(answers).toEqual([{ provider: "u11-second", model: "answer" }]);
		await session.prompt("second");
		expect(providers[0]!.state.callCount).toBe(2);
		expect(output).toHaveLength(2);
	});

	it("runs upstream retries before switching and skips them for auth and a missing model", async () => {
		const first = await setup(["503 unavailable"], true, 2);
		await first.session.prompt("retry");
		expect(first.providers[0]!.state.callCount).toBe(3);
		const second = await setup(["401 invalid key"], true, 2);
		await second.session.prompt("auth");
		expect(second.providers[0]!.state.callCount).toBe(1);
		const third = await setup(["model_not_found: service unavailable for this name"], true, 2);
		await third.session.prompt("missing");
		expect(third.output[0]).toMatchObject({ reason: "model_not_found" });
		expect(third.providers[0]!.state.callCount).toBe(1);
	});

	it("defers missing-key preflight to per-request authentication recovery", async () => {
		const { session, output, providers } = await setup([], true, 2, true, true);
		await session.prompt("missing key");
		expect(output).toHaveLength(1);
		expect(output[0]).toMatchObject({ reason: "auth" });
		expect(providers[0]!.state.callCount).toBe(0);
		expect(session.messages.at(-1)).toMatchObject({ provider: "u11-second", stopReason: "stop" });
	});

	it("lists exhausted attempts in order with one record per switch", async () => {
		const { session, output } = await setup(["503 unavailable", "429 rate limit", "401 invalid key"]);
		await session.prompt("fail");
		expect(output).toHaveLength(2);
		expect(session.messages.at(-1)).toMatchObject({
			errorMessage: expect.stringContaining(
				"u11-primary/answer (server_error) -> u11-second/answer (rate_limit) -> u11-third/answer (auth)",
			),
		});
	});

	it("keeps overflow in the compaction path", async () => {
		const { session, output, providers } = await setup(["prompt is too long: 200001 tokens > 200000 maximum"]);
		await session.prompt("overflow");
		expect(output).toEqual([]);
		expect(providers[1]!.state.callCount).toBe(0);
	});

	it("emits and stores the actual responder and keeps successful primary requests unchanged", async () => {
		const { session, output } = await setup([]);
		const answers: unknown[] = [];
		session.subscribe((event) => {
			if (event.type === "message_end" && event.message.role === "assistant") answers.push(event.message);
		});
		await session.prompt("primary");
		expect(answers).toHaveLength(1);
		expect(answers[0]).toMatchObject({ provider: "u11-primary", model: "answer" });
		expect(session.messages.at(-1)).toBe(answers[0]);
		expect(output).toEqual([]);
	});

	it("does not classify interrupted partial responses or aborts as connection failures", () => {
		expect(
			classifyProviderFailure(fauxAssistantMessage("partial", { stopReason: "error", errorMessage: "ECONNRESET" })),
		).toBeUndefined();
		expect(classifyProviderFailure(new DOMException("aborted", "AbortError"))).toBeUndefined();
		expect(classifyProviderFailure(new Error("connect ECONNREFUSED"))).toBe("connection");
	});

	it("clears the request's fallback model when the request ends without another switch", () => {
		const failing = (provider: string, id: string, errorMessage: string) => ({
			...fauxAssistantMessage([], { stopReason: "error", errorMessage }),
			provider,
			model: id,
		});
		const backup = { provider: "backup", id: "b" };
		const selected = { provider: "main", id: "a" };
		const sessionManager = {};
		const host = {
			settings: { section: () => [backup] },
			pi: { appendEntry: () => {} },
			emitOutput: () => {},
			report: () => {},
			onSessionStart: (listener: (ctx: ExtensionContext) => void) =>
				listener({ sessionManager, modelRegistry: { find: () => backup } } as unknown as ExtensionContext),
			onSessionShutdown: () => {},
		} as unknown as HostServices;
		cleanups.push(createFallbackFeature(host).dispose);
		const recovery = getModelFallback(sessionManager as Parameters<typeof getModelFallback>[0]);
		if (recovery === undefined) throw new Error("no recovery was installed");
		type Selected = Parameters<typeof recovery.model>[0];

		expect(recovery.recover(failing("main", "a", "503 Service unavailable"))).toBe(true);
		expect(recovery.model(selected as Selected)).toBe(backup);
		// The fallback model then fails in a way that is no reason to switch: the request is over, and the next
		// request must go to the model the user selected.
		recovery.observe(failing("backup", "b", "400 invalid request"));
		expect(recovery.model(selected as Selected)).toBe(selected);

		// The same when the list is exhausted.
		expect(recovery.recover(failing("main", "a", "503 Service unavailable"))).toBe(true);
		expect(recovery.recover(failing("backup", "b", "503 Service unavailable"))).toBe(false);
		expect(recovery.model(selected as Selected)).toBe(selected);
	});

	it("does not switch on abort", async () => {
		const { session, output, providers } = await setup([]);
		providers[0]!.setResponses([
			async (_context, options) => {
				await new Promise<void>((resolve) => {
					options?.signal?.addEventListener("abort", () => resolve(), { once: true });
					queueMicrotask(() => {
						void session.abort();
					});
				});
				return fauxAssistantMessage([], { stopReason: "aborted" });
			},
		]);
		await session.prompt("abort");
		expect(output).toEqual([]);
		expect(providers[1]!.state.callCount).toBe(0);
	});

	it("has the identical failing event sequence with an empty configuration", async () => {
		const sequences: string[][] = [];
		for (const install of [false, true]) {
			const { session } = await setup(["503 unavailable"], false, 0, install);
			const events: string[] = [];
			session.subscribe((event) => events.push(event.type));
			await session.prompt("fail");
			sequences.push(events);
		}
		expect(sequences[1]).toEqual(sequences[0]);
	});
});
