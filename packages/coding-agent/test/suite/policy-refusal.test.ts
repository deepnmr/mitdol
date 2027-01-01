import { type AssistantMessage, fauxAssistantMessage, type Message } from "@earendil-works/pi-ai";
import { afterEach, describe, expect, it } from "vitest";
import { prepareBranchEntries, prepareCompaction } from "../../src/core/compaction/index.ts";
import { convertToLlm, createCompactionSummaryMessage } from "../../src/core/messages.ts";
import { SessionManager } from "../../src/core/session-manager.ts";
import { createHarness, getMessageText, type Harness } from "./harness.ts";

const refusal: AssistantMessage = {
	...fauxAssistantMessage("", { stopReason: "error", errorMessage: "The model refused to complete the request" }),
	rawStopReason: "refusal",
};

function user(content: string) {
	return { role: "user" as const, content, timestamp: 1 };
}

describe("input a provider's content policy refused", () => {
	const harnesses: Harness[] = [];

	afterEach(() => {
		for (const harness of harnesses.splice(0)) harness.cleanup();
	});

	it("is not sent with the next prompt, and stays in the session", async () => {
		const harness = await createHarness();
		harnesses.push(harness);
		const requests: string[][] = [];
		const answer = (message: AssistantMessage) => (context: { messages: readonly Message[] }) => {
			requests.push(context.messages.filter((each) => each.role === "user").map(getMessageText));
			return message;
		};
		harness.setResponses([
			answer(fauxAssistantMessage("hello")),
			answer(refusal),
			answer(fauxAssistantMessage("answer")),
		]);

		await harness.session.prompt("greeting");
		await harness.session.prompt("refused question");
		await harness.session.prompt("new question");

		expect(requests).toEqual([
			["greeting"],
			["greeting", "refused question"],
			["greeting", "new question"],
		]);
		const recorded = harness.session.messages.filter((message) => message.role === "user").map(getMessageText);
		expect(recorded).toEqual(["greeting", "refused question", "new question"]);
	});

	it("does not take the compaction summary before it along", () => {
		const summary = createCompactionSummaryMessage("earlier work", 100, new Date(1).toISOString());
		const sent = convertToLlm([summary, user("refused question"), refusal, user("new question")]).map(getMessageText);
		expect(sent).toHaveLength(2);
		expect(sent[0]).toContain("earlier work");
		expect(sent[1]).toBe("new question");
	});

	it("does not reach a compaction summary, also when its refusal is kept", () => {
		const settings = { enabled: true, reserveTokens: 0, keepRecentTokens: 1 };
		const session = SessionManager.inMemory();
		session.appendMessage(user("greeting"));
		session.appendMessage(fauxAssistantMessage("hello"));
		session.appendMessage(user("refused question"));
		session.appendMessage(refusal);
		session.appendMessage(user("new question"));
		session.appendMessage(fauxAssistantMessage("answer"));
		session.appendMessage(user("last question"));
		const behind = prepareCompaction(session.getBranch(), settings);
		expect(behind?.messagesToSummarize.map(getMessageText)).toEqual(["greeting", "hello", "new question", "answer"]);

		const split = SessionManager.inMemory();
		split.appendMessage(user("greeting"));
		split.appendMessage(fauxAssistantMessage("hello"));
		split.appendMessage(user("refused question"));
		split.appendMessage({ ...refusal, content: [{ type: "text", text: "a partial answer" }] });
		const across = prepareCompaction(split.getBranch(), settings);
		expect(across?.firstKeptEntryId).toBe(split.getLeafId());
		expect(across?.messagesToSummarize.map(getMessageText)).toEqual(["greeting", "hello"]);
		expect(across?.turnPrefixMessages).toEqual([]);
	});

	it("does not reach a branch summary", () => {
		const session = SessionManager.inMemory();
		session.appendMessage(user("greeting"));
		session.appendMessage(fauxAssistantMessage("hello"));
		session.appendMessage(user("refused question"));
		session.appendMessage(refusal);
		session.appendMessage(user("new question"));
		expect(prepareBranchEntries(session.getBranch()).messages.map(getMessageText)).toEqual([
			"greeting",
			"hello",
			"new question",
		]);
	});

	it("leaves summaries alone when a request failed for another reason", () => {
		const session = SessionManager.inMemory();
		session.appendMessage(user("question"));
		session.appendMessage(fauxAssistantMessage("", { stopReason: "error", errorMessage: "fetch failed" }));
		session.appendMessage(user("again"));
		expect(prepareBranchEntries(session.getBranch()).messages.map(getMessageText)).toEqual(["question", "", "again"]);
	});
});
