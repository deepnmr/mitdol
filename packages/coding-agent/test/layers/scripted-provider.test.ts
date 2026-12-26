// Scripted providers emit normal assistant streams from layer replies.
import { type Api, type Message, type Model, normalizeContext } from "@earendil-works/pi-ai";
import { describe, expect, it } from "vitest";
import type { LayerScriptedReply, LayerScriptedRequest } from "../../src/layers/api-types.ts";
import { toProviderConfig } from "../../src/layers/scripted-provider.ts";

const model: Model<Api> = {
	id: "one",
	name: "One",
	provider: "small-script",
	api: "openai-completions",
	baseUrl: "scripted://local",
	reasoning: false,
	input: ["text"],
	contextWindow: 100,
	maxTokens: 20,
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
};

describe("provider configuration", () => {
	it("reads endpoint configuration once before validation", () => {
		let keyReads = 0;
		let headerReads = 0;
		const config = toProviderConfig({
			kind: "endpoint",
			api: "openai-completions",
			baseUrl: "https://example.invalid",
			get apiKeyEnv() {
				keyReads++;
				return "EXAMPLE_KEY";
			},
			get headers() {
				headerReads++;
				return { Example: "ok" };
			},
			models: [],
		});
		expect(config.headers).toEqual({ Example: "ok" });
		expect([keyReads, headerReads]).toEqual([1, 1]);
	});
	it("copies endpoint headers and fills or preserves model settings", () => {
		const headers = { "X-Test": "yes" };
		const config = toProviderConfig({
			kind: "endpoint",
			api: "openai-completions",
			baseUrl: "https://example.invalid",
			apiKeyEnv: "TEST_KEY",
			headers,
			models: [{ id: "one" }, { id: "two", name: "Two", reasoning: true, contextWindow: 64, maxTokens: 8 }],
		});
		expect(config).toMatchObject({
			// A reference to the variable, read at each request, not a copy of its value.
			apiKey: "$TEST_KEY",
			headers,
			models: [
				{ id: "one", name: "one", reasoning: false, contextWindow: 200000, maxTokens: 8192 },
				{ id: "two", name: "Two", reasoning: true, contextWindow: 64, maxTokens: 8 },
			],
		});
		expect(config.headers).not.toBe(headers);
		const bare = toProviderConfig({ kind: "endpoint", api: "openai-completions", baseUrl: "local", models: [] });
		expect(bare.apiKey).toBeUndefined();
		expect(bare.headers).toBeUndefined();
	});
});

describe("scripted streams", () => {
	it.each(['{"kind":"invalid"}', "null", '{"kind":"message","text":3}', '{"kind":"message","toolCalls":{}}'])(
		"ends malformed script replies with a provider error: %s",
		async (reply) => {
			const config = toProviderConfig({ kind: "scripted", models: [], respond: () => JSON.parse(reply) });
			const result = await config.streamSimple!(model, normalizeContext({ messages: [] })).result();
			expect(result.stopReason).toBe("error");
		},
	);
	it.each(["hello", "x", ""])("streams text %j in nonempty pieces", async (text) => {
		const config = toProviderConfig({
			kind: "scripted",
			models: [{ id: "one" }],
			respond: () => ({ kind: "message", text }),
		});
		const stream = config.streamSimple!(model, normalizeContext({ messages: [] }));
		const events = [];
		for await (const event of stream) events.push(event);
		expect(events.map((event) => event.type)).toEqual([
			"start",
			"text_start",
			...Array.from({ length: Math.min(2, text.length) }, () => "text_delta"),
			"text_end",
			"done",
		]);
		expect(events.flatMap((event) => (event.type === "text_delta" ? [event.delta] : [])).join("")).toBe(text);
		expect(await stream.result()).toMatchObject({
			content: [{ type: "text", text }],
			stopReason: "stop",
			model: "one",
		});
	});

	it("selects replies from model, turn, tool declarations and consecutive results", async () => {
		const requests: LayerScriptedRequest[] = [];
		const config = toProviderConfig({
			kind: "scripted",
			models: [{ id: "one" }, { id: "two" }],
			respond: (request) => {
				requests.push(request);
				return request.model === "two"
					? { kind: "message", toolCalls: [{ name: "keep", arguments: { count: request.turn } }] }
					: { kind: "message" };
			},
		});
		const messages: Message[] = [
			{
				role: "system",
				content: "tools",
				timestamp: 0,
				toolsAdded: [
					{ name: "drop", description: "", parameters: { type: "object" } },
					{ name: "keep", description: "", parameters: { type: "object" } },
				],
			},
			{ role: "system", content: [], timestamp: 0, toolsRemoved: [{ name: "drop" }] },
			{ role: "user", content: "question", timestamp: 0 },
			{
				role: "toolResult",
				toolCallId: "a",
				toolName: "first",
				isError: false,
				content: [{ type: "text", text: "first" }],
				timestamp: 0,
			},
			{
				role: "toolResult",
				toolCallId: "b",
				toolName: "keep",
				isError: true,
				content: [
					{ type: "image", data: "", mimeType: "image/png" },
					{ type: "text", text: "last" },
				],
				timestamp: 0,
			},
		];
		const empty = config.streamSimple!(model, normalizeContext({ messages: [] }));
		expect((await empty.result()).content).toEqual([]);
		const stream = config.streamSimple!({ ...model, id: "two" }, normalizeContext({ messages }));
		const types: string[] = [];
		for await (const event of stream) types.push(event.type);
		expect(types).toEqual(["start", "toolcall_start", "toolcall_end", "done"]);
		expect(await stream.result()).toMatchObject({
			stopReason: "toolUse",
			content: [{ type: "toolCall", name: "keep", arguments: { count: 1 } }],
		});
		expect(requests).toEqual([
			{ model: "one", lastText: "", turn: 0, tools: [], toolResults: [] },
			{
				model: "two",
				lastText: "last",
				turn: 1,
				tools: ["keep"],
				toolResults: [
					{ toolName: "first", text: "first", isError: false },
					{ toolName: "keep", text: "last", isError: true },
				],
			},
		]);
		await config.streamSimple!(
			model,
			normalizeContext({ messages: [{ role: "user", content: "plain", timestamp: 0 }] }),
		).result();
		expect(requests.at(-1)?.lastText).toBe("plain");
	});

	it.each([undefined, 429])("streams errors with status %s", async (status) => {
		const reply: LayerScriptedReply = { kind: "error", message: "unavailable", status };
		const config = toProviderConfig({ kind: "scripted", models: [], respond: () => reply });
		const stream = config.streamSimple!(model, normalizeContext({ messages: [] }));
		const events = [];
		for await (const event of stream) events.push(event);
		expect(events.map((event) => event.type)).toEqual(["error"]);
		expect(await stream.result()).toMatchObject({
			stopReason: "error",
			errorMessage: status === undefined ? "unavailable" : "429 unavailable",
		});
	});

	it("turns rejected responders into terminal provider errors", async () => {
		const config = toProviderConfig({
			kind: "scripted",
			models: [],
			respond: async () => {
				throw new Error("broken response");
			},
		});
		expect(await config.streamSimple!(model, normalizeContext({ messages: [] })).result()).toMatchObject({
			errorMessage: "broken response",
			stopReason: "error",
		});
	});
});
