// Fits the conversation text of a summarization request into the summary model's context window.

import type { AgentMessage } from "@earendil-works/pi-agent-core";
import { estimateTextChars } from "@earendil-works/pi-ai/utils/estimate";
import { convertToLlm } from "../messages.ts";
import { sliceHead } from "../tools/truncate.ts";
import { serializeConversation } from "./utils.ts";

/** Share of the context window the whole request may take; the rest is for the summary and estimation error. */
const REQUEST_WINDOW_SHARE = 0.6;
/** The conversation always gets this much, however long the instructions and the previous summary are. */
const MIN_CONVERSATION_TOKENS = 256;
/** A message cut to fit keeps at least this much, so the summary still sees what it was about. */
const MIN_CUT_CHARS = 200;

const CUT_NOTE = /\n\n\[\.\.\. (\d+) more characters truncated\]$/;

/** One message as the summary request shows it. */
interface SummaryPart {
	text: string;
	tokens: number;
	/** `request`: something the user said or ran. `toolStep`: an assistant message with tool calls, or a tool result. */
	kind: "request" | "toolStep" | "other";
	/** Parts that are dropped together: a message with tool calls and the results of those calls. */
	group: number;
}

/** The conversation of a summary request, one part per message, and how many messages were left out to fit. */
export interface SummaryInput {
	parts: SummaryPart[];
	omitted: number;
}

/** Tokens of text as it is sent. */
function textTokens(text: string): number {
	return Math.ceil(estimateTextChars(text) / 4);
}

/** Splits messages into the parts of a summary request. */
export function createSummaryInput(messages: AgentMessage[]): SummaryInput {
	const parts: SummaryPart[] = [];
	const groupOfCall = new Map<string, number>();
	messages.forEach((message, group) => {
		let kind: SummaryPart["kind"] = message.role === "user" || message.role === "bashExecution" ? "request" : "other";
		let partGroup = group;
		if (message.role === "assistant") {
			for (const block of message.content) {
				if (block.type !== "toolCall") continue;
				kind = "toolStep";
				groupOfCall.set(block.id, group);
			}
		} else if (message.role === "toolResult") {
			kind = "toolStep";
			partGroup = groupOfCall.get(message.toolCallId) ?? group;
		}
		const text = serializeConversation(convertToLlm([message]));
		if (text) parts.push({ text, tokens: textTokens(text), kind, group: partGroup });
	});
	return { parts, omitted: 0 };
}

/** The conversation text of the request. */
export function formatSummaryInput(input: SummaryInput): string {
	const text = input.parts.map((part) => part.text).join("\n\n");
	if (input.omitted === 0) return text;
	return `[${input.omitted} earlier messages were left out to fit the context window]\n\n${text}`;
}

/** Fits the conversation next to `promptText` into a window of `contextWindow` tokens; 0 means the size is unknown. */
export function fitSummaryInput(input: SummaryInput, contextWindow: number, promptText: string): SummaryInput {
	if (contextWindow <= 0) return input;
	const budget = Math.floor(contextWindow * REQUEST_WINDOW_SHARE) - textTokens(promptText);
	return reduceSummaryInput(input, Math.max(MIN_CONVERSATION_TOKENS, budget));
}

/** Half of the conversation, for another attempt after the provider rejected it as too long; undefined if it can't shrink. */
export function halveSummaryInput(input: SummaryInput): SummaryInput | undefined {
	const total = totalTokens(input.parts);
	const halved = reduceSummaryInput(input, Math.floor(total / 2));
	return totalTokens(halved.parts) < total ? halved : undefined;
}

function totalTokens(parts: readonly SummaryPart[]): number {
	return parts.reduce((sum, part) => sum + part.tokens, 0);
}

/**
 * Leaves out what a summary needs least until the conversation fits `targetTokens`: the oldest tool steps, then the
 * oldest other messages, both before the last request, then the oldest tool steps after it. The newest part always
 * stays. If what is left is still too long, its longest messages are cut.
 */
function reduceSummaryInput(input: SummaryInput, targetTokens: number): SummaryInput {
	let total = totalTokens(input.parts);
	if (total <= targetTokens) return input;

	const newest = input.parts.length - 1;
	const lastRequest = input.parts.findLastIndex((part) => part.kind === "request");
	const boundary = lastRequest === -1 ? newest : lastRequest;
	const membersOfGroup = Map.groupBy(input.parts.keys(), (index) => input.parts[index].group);
	const dropped = new Set<number>();
	const dropOldest = (from: number, to: number, matches: (part: SummaryPart) => boolean): void => {
		for (let index = from; index < to && total > targetTokens; index++) {
			if (dropped.has(index) || !matches(input.parts[index])) continue;
			const members = membersOfGroup.get(input.parts[index].group) ?? [];
			if (members.includes(newest)) continue;
			for (const member of members) {
				dropped.add(member);
				total -= input.parts[member].tokens;
			}
		}
	};
	dropOldest(0, boundary, (part) => part.kind === "toolStep");
	dropOldest(0, boundary, () => true);
	dropOldest(boundary + 1, newest, (part) => part.kind === "toolStep");

	const parts = input.parts.filter((_part, index) => !dropped.has(index));
	return { parts: cutLongest(parts, targetTokens), omitted: input.omitted + dropped.size };
}

/** Cuts the ends of the longest parts until all of them fit `targetTokens` or none can be cut further. */
function cutLongest(parts: readonly SummaryPart[], targetTokens: number): SummaryPart[] {
	const result = [...parts];
	const byLength = [...result.keys()].sort((a, b) => result[b].tokens - result[a].tokens);
	let excess = totalTokens(result) - targetTokens;
	for (const index of byLength) {
		if (excess <= 0) break;
		const part = result[index];
		const cut = cutPart(part, part.tokens - excess);
		excess -= part.tokens - cut.tokens;
		result[index] = cut;
	}
	return result;
}

function cutPart(part: SummaryPart, targetTokens: number): SummaryPart {
	// A second cut replaces the note of the first and counts what both removed.
	const note = CUT_NOTE.exec(part.text);
	const text = note ? part.text.slice(0, note.index) : part.text;
	const alreadyCut = note ? Number(note[1]) : 0;
	let keep = Math.floor((text.length * Math.max(0, targetTokens)) / part.tokens);
	for (;;) {
		keep = Math.max(MIN_CUT_CHARS, keep);
		if (keep >= text.length) return part;
		const head = sliceHead(text, keep);
		const cut = `${head}\n\n[... ${text.length - head.length + alreadyCut} more characters truncated]`;
		const tokens = textTokens(cut);
		if (tokens <= targetTokens || keep === MIN_CUT_CHARS)
			return tokens < part.tokens ? { ...part, text: cut, tokens } : part;
		keep = Math.floor(keep * 0.8);
	}
}
