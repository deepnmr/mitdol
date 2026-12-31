import type { AgentMessage, StreamFn } from "@earendil-works/pi-agent-core";
import { createAssistantMessageEventStream, fauxAssistantMessage, type Model } from "@earendil-works/pi-ai";
import { describe, expect, it } from "vitest";
import { type CompactionPreparation, compact } from "../src/core/compaction/index.ts";
import {
	formatUserLanguageNote,
	readUserLanguage,
	splitUserLanguageNote,
} from "../src/core/compaction/user-language.ts";

function user(text: string): AgentMessage {
	return { role: "user", content: text, timestamp: 1 };
}

describe("readUserLanguage", () => {
	it.each([
		["한국어로 쓴 요청이다", "Korean"],
		["packages/ai 의 retry.ts 에서 timeout 처리 좀 고쳐줘", "Korean"],
		["この関数を直してください", "Japanese"],
		["请修复这个函数的错误", "Chinese"],
		["Διόρθωσε αυτή τη συνάρτηση", "Greek"],
	])("names the language of %j", (text, language) => {
		expect(readUserLanguage([user(text)])).toEqual({ kind: "named", language });
	});

	it("leaves Latin-script and other shared scripts unnamed", () => {
		expect(readUserLanguage([user("please fix the build")])).toEqual({ kind: "other" });
		expect(readUserLanguage([user("исправь эту функцию")])).toEqual({ kind: "other" });
		expect(readUserLanguage([user('rename the label "저장" to "보관" in the settings page of the app')])).toEqual({
			kind: "other",
		});
	});

	it("reads the request, not what is pasted under it", () => {
		const pasted = "Error: something failed badly\n    at run (file.js:1:2)\nthe quick brown fox jumps over it all";
		expect(readUserLanguage([user(`이 오류 고쳐줘\n${pasted}`)])).toEqual({ kind: "named", language: "Korean" });
		expect(readUserLanguage([user(`fix this please\n\`\`\`\n한국어 주석이 많은 코드\n\`\`\``)])).toEqual({
			kind: "other",
		});
	});

	it("follows the newest messages", () => {
		const korean = Array.from({ length: 5 }, () => user("이 함수를 고쳐줘"));
		const english = Array.from({ length: 5 }, () => user("now fix the other function"));

		expect(readUserLanguage([...korean, ...english])).toEqual({ kind: "other" });
		expect(readUserLanguage([...english, ...korean, user("run tests")])).toEqual({
			kind: "named",
			language: "Korean",
		});
	});

	it("does not guess without the user's words", () => {
		expect(readUserLanguage([fauxAssistantMessage("한국어 답"), user("```\ncode\n```")])).toEqual({
			kind: "unknown",
		});
	});
});

it("takes its own note out of a summary", () => {
	const note = formatUserLanguageNote({ kind: "named", language: "Korean" });
	expect(splitUserLanguageNote(`## Goal\nx${note}`)).toEqual({
		summary: "## Goal\nx",
		language: { kind: "named", language: "Korean" },
	});
	expect(splitUserLanguageNote("## Goal")).toEqual({ summary: "## Goal", language: { kind: "unknown" } });
});

describe("compact", () => {
	const model: Model<"anthropic-messages"> = {
		id: "test-model",
		name: "Test Model",
		api: "anthropic-messages",
		provider: "anthropic",
		baseUrl: "https://api.anthropic.com",
		reasoning: false,
		input: ["text"],
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		contextWindow: 200_000,
		maxTokens: 8192,
	};

	async function run(messages: AgentMessage[], previousSummary?: string) {
		const prompts: string[] = [];
		const streamFn: StreamFn = (_model, context) => {
			prompts.push(JSON.stringify(context.messages.at(-1)));
			const stream = createAssistantMessageEventStream();
			queueMicrotask(() =>
				stream.push({ type: "done", reason: "stop", message: fauxAssistantMessage("## Goal\nIn English") }),
			);
			return stream;
		};
		const preparation: CompactionPreparation = {
			firstKeptEntryId: "keep",
			messagesToSummarize: messages,
			turnPrefixMessages: [],
			isSplitTurn: false,
			tokensBefore: 100,
			previousSummary,
			fileOps: { read: new Set(), written: new Set(), edited: new Set() },
			settings: { enabled: true, reserveTokens: 2000, keepRecentTokens: 20 },
		};
		const { summary } = await compact(
			preparation,
			model,
			"key",
			undefined,
			undefined,
			undefined,
			undefined,
			streamFn,
		);
		return { summary, prompt: prompts[0] };
	}

	it("adds the user's language to an English summary and asks the model to record it", async () => {
		const { summary, prompt } = await run([user("이 함수를 고쳐줘")]);

		expect(summary).toMatch(/^## Goal\nIn English\n\n<user-language>\nKorean: /);
		expect(prompt).toContain("The language the user writes in, and any language they asked for replies in");
	});

	it("carries the language over a compaction without user messages, once", async () => {
		const first = await run([user("이 함수를 고쳐줘")]);
		const second = await run([fauxAssistantMessage("working")], first.summary);

		expect(second.prompt).not.toContain("<user-language>");
		expect(second.summary.match(/<user-language>/g)).toHaveLength(1);
		expect(second.summary).toContain("Korean");
	});

	it("drops the note once the user writes in another language", async () => {
		const first = await run([user("이 함수를 고쳐줘")]);
		const second = await run([user("please continue with the tests")], first.summary);

		expect(second.summary).not.toContain("<user-language>");
	});
});
