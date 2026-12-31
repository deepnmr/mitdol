import type { AssistantMessage, ImageContent, Message, TextContent, TranscriptContext, Usage } from "../types.ts";
import { getSystemMessageText } from "./text.ts";

export interface ContextUsageEstimate {
	/** Estimated total context tokens. */
	tokens: number;
	/** Tokens reported by the most recent applicable assistant usage block. */
	usageTokens: number;
	/** Estimated tokens after the most recent applicable assistant usage block. */
	trailingTokens: number;
	/** Index of the applicable message that provided usage, or null when none exists. */
	lastUsageIndex: number | null;
}

const CHARS_PER_TOKEN = 3.5;
const ESTIMATED_IMAGE_CHARS = 4800;

/**
 * Weight of one Chinese, Japanese or Korean character in characters of prose. The characters-per-token ratios are those
 * of Latin text; a Korean syllable, kana or Han character takes most of a token by itself (3 / 4 = 0.75 tokens).
 */
const CJK_CHAR_WEIGHT = 3;

/**
 * The length of `text` for a characters-per-token estimate: its UTF-16 length, with every CJK character weighted by how
 * much denser it tokenizes than Latin prose.
 */
export function estimateTextChars(text: string): number {
	let extra = 0;
	for (let i = 0; i < text.length; i++) {
		const unit = text.charCodeAt(i);
		if (unit < 0x1100) continue;
		if (isCjkUnit(unit)) {
			extra += CJK_CHAR_WEIGHT - 1;
		} else if (unit >= 0xd840 && unit <= 0xd87e) {
			// Supplementary Han (U+20000 to U+2FA1F) is a surrogate pair; both of its units are weighted.
			const codePoint = text.codePointAt(i) ?? 0;
			if (codePoint >= 0x20000 && codePoint <= 0x2fa1f) {
				extra += 2 * (CJK_CHAR_WEIGHT - 1);
				i++;
			}
		}
	}
	return text.length + extra;
}

function isCjkUnit(unit: number): boolean {
	return (
		unit <= 0x11ff || // Hangul Jamo, from the caller's lower bound U+1100
		(unit >= 0x2e80 && unit <= 0x9fff) || // radicals, CJK punctuation, kana, Han
		(unit >= 0xac00 && unit <= 0xd7af) || // Hangul syllables
		(unit >= 0xf900 && unit <= 0xfaff) || // compatibility Han
		(unit >= 0xff00 && unit <= 0xffef) // full-width and half-width forms
	);
}

export function calculateContextTokens(usage: Usage): number {
	return usage.totalTokens || usage.input + usage.output + usage.cacheRead + usage.cacheWrite;
}

function safeJsonStringify(value: unknown): string {
	try {
		return JSON.stringify(value) ?? "undefined";
	} catch {
		return "[unserializable]";
	}
}

function estimateTextAndImageContentChars(content: string | Array<TextContent | ImageContent>): number {
	if (typeof content === "string") return estimateTextChars(content);

	let chars = 0;
	for (const block of content) chars += block.type === "text" ? estimateTextChars(block.text) : ESTIMATED_IMAGE_CHARS;
	return chars;
}

export function estimateTextTokens(text: string): number {
	return Math.ceil(estimateTextChars(text) / CHARS_PER_TOKEN);
}

export function estimateTextAndImageContentTokens(content: string | Array<TextContent | ImageContent>): number {
	return Math.ceil(estimateTextAndImageContentChars(content) / CHARS_PER_TOKEN);
}

export function estimateMessageTokens(message: Message): number {
	let chars = 0;

	if (message.role === "system") {
		return (
			estimateTextTokens(getSystemMessageText(message)) +
			estimateToolsTokens(message.toolsAdded) +
			estimateToolsTokens(message.toolsRemoved)
		);
	}
	if (message.role === "user") return estimateTextAndImageContentTokens(message.content);
	if (message.role === "toolResult") return estimateTextAndImageContentTokens(message.content);

	for (const block of message.content) {
		if (block.type === "text") {
			chars += estimateTextChars(block.text);
		} else if (block.type === "thinking") {
			chars += estimateTextChars(block.thinking);
		} else {
			chars += block.name.length + estimateTextChars(safeJsonStringify(block.arguments));
		}
	}
	return Math.ceil(chars / CHARS_PER_TOKEN);
}

function getLastAssistantUsageInfo(messages: readonly Message[]): { usage: Usage; index: number } | undefined {
	let latestPrefixTimestamp = Number.NEGATIVE_INFINITY;
	let usageInfo: { usage: Usage; index: number } | undefined;

	for (let i = 0; i < messages.length; i++) {
		const message = messages[i];
		if (message.role === "assistant") {
			const assistant = message as AssistantMessage;
			// A newer prefix message was inserted after this response (for example, a
			// compaction summary), so its usage cannot describe the current prefix.
			const usageAppliesToPrefix = assistant.timestamp >= latestPrefixTimestamp;
			if (
				usageAppliesToPrefix &&
				assistant.stopReason !== "aborted" &&
				assistant.stopReason !== "error" &&
				calculateContextTokens(assistant.usage) > 0
			) {
				usageInfo = { usage: assistant.usage, index: i };
			}
		}
		latestPrefixTimestamp = Math.max(latestPrefixTimestamp, message.timestamp);
	}

	return usageInfo;
}

export function estimateContextTokens(context: TranscriptContext | readonly Message[]): ContextUsageEstimate {
	const messages = "messages" in context ? context.messages : context;
	const usageInfo = getLastAssistantUsageInfo(messages);
	if (usageInfo) {
		const usageTokens = calculateContextTokens(usageInfo.usage);
		let trailingTokens = 0;
		for (let i = usageInfo.index + 1; i < messages.length; i++) {
			trailingTokens += estimateMessageTokens(messages[i]);
		}
		return { tokens: usageTokens + trailingTokens, usageTokens, trailingTokens, lastUsageIndex: usageInfo.index };
	}

	let tokens = 0;
	for (const message of messages) tokens += estimateMessageTokens(message);
	return { tokens, usageTokens: 0, trailingTokens: tokens, lastUsageIndex: null };
}

function estimateToolsTokens(tools: readonly unknown[] | undefined): number {
	if (!tools || tools.length === 0) return 0;
	return estimateTextTokens(safeJsonStringify(tools));
}
