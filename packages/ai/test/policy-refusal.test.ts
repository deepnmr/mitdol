import { describe, expect, it } from "vitest";
import { transformMessages } from "../src/api/transform-messages.ts";
import type { AssistantMessage, Message, Model, ToolResultMessage, UserMessage } from "../src/types.ts";
import {
	isPolicyRefusal,
	omitRefusedInput,
	REFUSED_TOOL_RESULT_TEXT,
	replaceRefusedInput,
} from "../src/utils/policy-refusal.ts";

const model: Model<"anthropic-messages"> = {
	id: "test-model",
	name: "Test Model",
	api: "anthropic-messages",
	provider: "anthropic",
	baseUrl: "https://api.anthropic.com",
	reasoning: false,
	input: ["text", "image"],
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	contextWindow: 200000,
	maxTokens: 8192,
};

function user(content: string): UserMessage {
	return { role: "user", content, timestamp: 1 };
}

function assistant(content: string, fields: Partial<AssistantMessage> = {}): AssistantMessage {
	return {
		role: "assistant",
		content: content === "" ? [] : [{ type: "text", text: content }],
		api: model.api,
		provider: model.provider,
		model: model.id,
		usage: {
			input: 0,
			output: 0,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 0,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
		stopReason: "stop",
		timestamp: 1,
		...fields,
	};
}

function toolCall(id: string): AssistantMessage {
	return assistant("", {
		content: [{ type: "toolCall", id, name: "read", arguments: { path: "a.txt" } }],
		stopReason: "toolUse",
	});
}

function toolResult(toolCallId: string, text: string): ToolResultMessage {
	return {
		role: "toolResult",
		toolCallId,
		toolName: "read",
		content: [{ type: "text", text }],
		isError: false,
		timestamp: 1,
	};
}

const refusal = assistant("", {
	stopReason: "error",
	rawStopReason: "refusal",
	errorMessage: "The model refused to complete the request",
});
const networkError = assistant("", { stopReason: "error", errorMessage: "fetch failed" });

describe("isPolicyRefusal", () => {
	it.each([
		"refusal",
		"sensitive",
		"content_filter",
		"incomplete.content_filter",
		"SAFETY",
		"PROHIBITED_CONTENT",
		"guardrail_intervened",
	])("takes the stop reason %s as a refusal", (rawStopReason) => {
		expect(isPolicyRefusal(assistant("", { stopReason: "error", rawStopReason }))).toBe(true);
	});

	it.each([
		'400 {"type":"error","error":{"message":"This request was blocked under Anthropic\'s Usage Policy."}}',
		"invalid_prompt: Invalid prompt: your prompt was flagged as potentially violating our usage policy.",
		"The response was filtered due to the prompt triggering Azure OpenAI's content management policy.",
		"Google prompt blocked: SAFETY. Safety rating: HARM_CATEGORY_HARASSMENT (HIGH)",
	])("takes the provider error as a refusal: %s", (errorMessage) => {
		expect(isPolicyRefusal(assistant("", { stopReason: "error", errorMessage }))).toBe(true);
	});

	it("does not take other failures, finished answers or quoted texts as refusals", () => {
		expect(isPolicyRefusal(networkError)).toBe(false);
		expect(isPolicyRefusal(assistant("", { stopReason: "error", rawStopReason: "MALFORMED_FUNCTION_CALL" }))).toBe(
			false,
		);
		expect(isPolicyRefusal(assistant("It was blocked under Anthropic's Usage Policy."))).toBe(false);
		expect(isPolicyRefusal(assistant("partial", { rawStopReason: "content_filter" }))).toBe(false);
	});
});

describe("refused input in later requests", () => {
	it("does not send a refused user message again", () => {
		const messages: Message[] = [
			user("first"),
			assistant("answer"),
			user("refused question"),
			refusal,
			user("new question"),
		];
		expect(transformMessages(messages, model)).toEqual([user("first"), assistant("answer"), user("new question")]);
	});

	it("keeps accepted steps of the turn and sends only a note for the refused tool result", () => {
		const messages: Message[] = [
			user("read both"),
			toolCall("call_1"),
			toolResult("call_1", "fine"),
			toolCall("call_2"),
			toolResult("call_2", "refused content"),
			refusal,
			user("go on"),
		];
		expect(transformMessages(messages, model)).toEqual([
			user("read both"),
			toolCall("call_1"),
			toolResult("call_1", "fine"),
			toolCall("call_2"),
			toolResult("call_2", REFUSED_TOOL_RESULT_TEXT),
			user("go on"),
		]);
	});

	it("leaves out every message that was new in the refused request", () => {
		const messages: Message[] = [user("unanswered"), networkError, user("refused"), refusal, user("next")];
		expect(transformMessages(messages, model)).toEqual([user("next")]);
	});

	it("keeps a message the model had begun to answer", () => {
		const aborted = assistant("partial answer", { stopReason: "aborted" });
		expect(transformMessages([user("begun"), aborted, user("refused"), refusal, user("next")], model)).toEqual([
			user("begun"),
			user("next"),
		]);
	});

	it("keeps the input of a request that failed for another reason", () => {
		const messages: Message[] = [user("question"), networkError, user("again")];
		expect(transformMessages(messages, model)).toEqual([user("question"), user("again")]);
		expect(omitRefusedInput(messages)).toBe(messages);
	});

	it("keeps system messages, summaries and messages that only accompany the input", () => {
		const messages = [
			{ role: "system" },
			{ role: "compactionSummary" },
			{ role: "custom" },
			{ role: "bashExecution" },
			{ role: "user" },
			refusal,
			{ role: "custom" },
			refusal,
		];
		expect(replaceRefusedInput(messages).map((message) => message?.role)).toEqual([
			"system",
			"compactionSummary",
			"custom",
			undefined,
			undefined,
			undefined,
			undefined,
			undefined,
		]);
	});
});
