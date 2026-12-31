import type { AgentMessage, StreamFn } from "@earendil-works/pi-agent-core";
import {
	type AssistantMessage,
	createAssistantMessageEventStream,
	fauxAssistantMessage,
	type Model,
	type TranscriptContext,
} from "@earendil-works/pi-ai";
import { estimateTextTokens } from "@earendil-works/pi-ai/utils/estimate";
import { describe, expect, it } from "vitest";
import { type CompactionPreparation, compact, generateSummaryWithUsage } from "../src/core/compaction/index.ts";
import {
	createSummaryInput,
	fitSummaryInput,
	formatSummaryInput,
	halveSummaryInput,
} from "../src/core/compaction/summary-input.ts";

function user(text: string): AgentMessage {
	return { role: "user", content: text, timestamp: 1 };
}

function assistantText(text: string): AgentMessage {
	return fauxAssistantMessage(text);
}

function toolStep(id: string, output: string): AgentMessage[] {
	return [
		fauxAssistantMessage([{ type: "toolCall", id, name: "read", arguments: { path: `${id}.ts` } }]),
		{
			role: "toolResult",
			toolCallId: id,
			toolName: "read",
			content: [{ type: "text", text: output }],
			isError: false,
			timestamp: 1,
		},
	];
}

function fit(messages: AgentMessage[], contextWindow: number): string {
	return formatSummaryInput(fitSummaryInput(createSummaryInput(messages), contextWindow, ""));
}

describe("summary input", () => {
	it("leaves a conversation that fits, or whose window is unknown, as it is", () => {
		const messages = [user("ask"), ...toolStep("a", "output"), assistantText("done")];
		const expected =
			'[User]: ask\n\n[Assistant tool calls]: read(path="a.ts")\n\n[Tool result]: output\n\n[Assistant]: done';

		expect(fit(messages, 100_000)).toBe(expected);
		expect(fit(messages, 0)).toBe(expected);
	});

	it("leaves out the oldest tool steps first, each call together with its result", () => {
		const messages = [
			user("first request"),
			...toolStep("old", "x".repeat(1900)),
			...toolStep("newer", "y".repeat(1900)),
			user("last request"),
		];

		// 60 % of the window: 600 tokens, one step of about 480 fits.
		const text = fit(messages, 1000);

		expect(text).not.toContain("old.ts");
		expect(text).not.toContain("xxx");
		expect(text).toContain("newer.ts");
		expect(text).toContain("yyy");
		expect(text).toContain("first request");
		expect(text).toContain("last request");
		expect(text).toMatch(/^\[2 earlier messages were left out/);
	});

	it("then leaves out the oldest other messages, and the steps after the last request last", () => {
		const messages = [
			user(`first ${"a".repeat(4000)}`),
			assistantText("early answer"),
			user("last request"),
			...toolStep("old", "x".repeat(1900)),
			...toolStep("newer", "y".repeat(1900)),
		];

		const text = fit(messages, 1000);

		expect(text).not.toContain("first");
		expect(text).toContain("last request");
		expect(text).not.toContain("old.ts");
		expect(text).toContain("newer.ts");
	});

	it("cuts a request that alone is too long, and counts a second cut together with the first", () => {
		const input = fitSummaryInput(createSummaryInput([user(`fix this: ${"a".repeat(100_000)}`)]), 10_000, "");
		const text = formatSummaryInput(input);

		expect(text.length / 4).toBeLessThanOrEqual(6000);
		expect(text.length / 4).toBeGreaterThan(4500);
		expect(text).toMatch(/^\[User\]: fix this: a+\n\n\[\.\.\. \d+ more characters truncated\]$/);

		const halved = formatSummaryInput(halveSummaryInput(input)!);
		expect(halved.length / 4).toBeLessThanOrEqual(3000);
		const [, kept, cut] = /^\[User\]: fix this: (a+)\n\n\[\.\.\. (\d+) more characters truncated\]$/.exec(halved)!;
		expect(kept.length + Number(cut)).toBe(100_000);
	});

	it("measures Korean text by its tokens", () => {
		const text = fit([user("가".repeat(20_000))], 10_000);
		expect(estimateTextTokens(text)).toBeLessThan(7000);
	});

	it("cannot halve what is already short", () => {
		expect(halveSummaryInput(createSummaryInput([user("short")]))).toBeUndefined();
	});
});

const model: Model<"anthropic-messages"> = {
	id: "small",
	name: "Small",
	api: "anthropic-messages",
	provider: "anthropic",
	baseUrl: "https://api.anthropic.com",
	reasoning: false,
	input: ["text"],
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	contextWindow: 20_000,
	maxTokens: 4096,
};

const OVERFLOW = "prompt is too long: 21000 tokens > 20000 maximum";

/** A provider that answers with the given replies in turn and records the size of every prompt. */
function scriptedStream(replies: AssistantMessage[]): { streamFn: StreamFn; prompts: string[] } {
	const prompts: string[] = [];
	const streamFn: StreamFn = (_model, context: TranscriptContext) => {
		const last = context.messages.at(-1);
		if (last?.role !== "user" || typeof last.content === "string") throw new Error("expected a user prompt");
		prompts.push(last.content.map((block) => (block.type === "text" ? block.text : "")).join(""));
		const message = { ...replies[prompts.length - 1], api: model.api, provider: model.provider, model: model.id };
		const stream = createAssistantMessageEventStream();
		queueMicrotask(() =>
			stream.push(
				message.stopReason === "error"
					? { type: "error", reason: "error", error: message }
					: { type: "done", reason: "stop", message },
			),
		);
		return stream;
	};
	return { streamFn, prompts };
}

const overflow = fauxAssistantMessage("", { stopReason: "error", errorMessage: OVERFLOW });
const longConversation = Array.from({ length: 40 }, (_, index) => user(`${index}: ${"word ".repeat(1000)}`));

function summarize(streamFn: StreamFn) {
	return generateSummaryWithUsage(
		longConversation,
		model,
		undefined,
		"key",
		undefined,
		undefined,
		undefined,
		undefined,
		undefined,
		streamFn,
	);
}

describe("summary requests", () => {
	it("sizes the request for the model's window before it is sent", async () => {
		const { streamFn, prompts } = scriptedStream([fauxAssistantMessage("summary")]);

		await expect(summarize(streamFn)).resolves.toMatchObject({ text: "summary" });

		expect(prompts).toHaveLength(1);
		expect(prompts[0].length / 4).toBeLessThanOrEqual(12_100);
		expect(prompts[0]).toContain("39: word");
	});

	it("sends half as much once more when the provider still finds it too long", async () => {
		const { streamFn, prompts } = scriptedStream([overflow, fauxAssistantMessage("summary")]);

		await expect(summarize(streamFn)).resolves.toMatchObject({ text: "summary" });

		expect(prompts).toHaveLength(2);
		expect(prompts[1].length).toBeLessThan(prompts[0].length * 0.6);
	});

	it("gives up after the second rejection", async () => {
		const { streamFn, prompts } = scriptedStream([overflow, overflow]);

		await expect(summarize(streamFn)).rejects.toThrow(OVERFLOW);
		expect(prompts).toHaveLength(2);
	});

	it("does not send other errors again with less text", async () => {
		const { streamFn, prompts } = scriptedStream([
			fauxAssistantMessage("", { stopReason: "error", errorMessage: "invalid api key" }),
		]);

		await expect(summarize(streamFn)).rejects.toThrow("invalid api key");
		expect(prompts).toHaveLength(1);
	});

	it("fits and retries the prefix of a split turn too", async () => {
		const { streamFn, prompts } = scriptedStream([overflow, fauxAssistantMessage("prefix")]);
		const preparation: CompactionPreparation = {
			firstKeptEntryId: "keep",
			messagesToSummarize: [],
			turnPrefixMessages: longConversation,
			isSplitTurn: true,
			tokensBefore: 100,
			fileOps: { read: new Set(), written: new Set(), edited: new Set() },
			settings: { enabled: true, reserveTokens: 2000, keepRecentTokens: 20 },
		};

		const result = await compact(
			preparation,
			model,
			"key",
			undefined,
			undefined,
			undefined,
			undefined,
			streamFn,
		);

		expect(result.summary).toContain("prefix");
		expect(prompts).toHaveLength(2);
		expect(prompts[1].length).toBeLessThan(prompts[0].length * 0.6);
	});
});
