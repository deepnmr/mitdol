// Finds requests a provider's content policy refused, and keeps their input out of later requests.

import type { AssistantMessage, TextContent } from "../types.ts";

/**
 * Stop reasons, as providers report them, that mean a content policy or safety filter blocked the request or its
 * answer: Anthropic, OpenAI-compatible completions and Responses, Gemini and Vertex, Bedrock. Reasons for a failure of
 * another kind, such as a malformed tool call or a recitation, are not in here.
 */
const POLICY_STOP_REASONS: ReadonlySet<string> = new Set([
	"refusal",
	"sensitive",
	"content_filter",
	"SAFETY",
	"PROHIBITED_CONTENT",
	"BLOCKLIST",
	"SPII",
	"IMAGE_SAFETY",
	"IMAGE_PROHIBITED_CONTENT",
	"MODEL_ARMOR",
	"guardrail_intervened",
	"content_filtered",
]);

/** Error texts of refusals that arrive as a failed request, without a stop reason. */
const POLICY_ERROR_PATTERNS: readonly RegExp[] = [
	// Anthropic
	/blocked under Anthropic's Usage Policy/i,
	/safeguards flagged this (?:message|session)/i,
	// OpenAI: `invalid_prompt` and the cybersecurity check
	/flagged as potentially violating our usage policy/i,
	/flagged for possible cybersecurity risk/i,
	// Azure OpenAI
	/content management policy/i,
	/"code"\s*:\s*"content_filter"/,
	// Gemini and Vertex (`formatGooglePromptBlockError`)
	/\bprompt blocked: (?:SAFETY|PROHIBITED_CONTENT|BLOCKLIST|IMAGE_SAFETY|MODEL_ARMOR|JAILBREAK)\b/,
];

/** What the model reads in place of a tool result that was part of a refused request. */
export const REFUSED_TOOL_RESULT_TEXT =
	"[This result was removed: the provider's content policy refused the request that contained it.]";

/**
 * Whether the provider's content policy refused the request this message answers. Only the provider's stop reason and
 * error text count, never the message's content: a reply that quotes such a text is no refusal.
 */
export function isPolicyRefusal(message: AssistantMessage): boolean {
	if (message.stopReason !== "error") return false;
	// Some APIs report two reasons joined by a dot, such as "incomplete.content_filter".
	if (message.rawStopReason?.split(".").some((reason) => POLICY_STOP_REASONS.has(reason))) return true;
	const error = message.errorMessage;
	return error !== undefined && POLICY_ERROR_PATTERNS.some((pattern) => pattern.test(error));
}

/**
 * For each message, what later requests and summaries carry instead: the message itself, a tool result without its
 * content, or undefined for a message to leave out. Sent again, refused input makes the next request fail as well.
 *
 * Refused input is what was new in the refused request: everything since the model last answered. User messages in it are
 * left out together with the refusal. A tool result keeps its place, because its call was answered, but loses its
 * content. Summaries and system messages are never input.
 *
 * The messages may have roles an application adds, with the meaning they have in the coding agent: `bashExecution` is a
 * command the user ran, and `custom` a message from an extension, which is input only when nothing else is.
 */
export function replaceRefusedInput<T extends { role: string }>(messages: readonly T[]): (T | undefined)[] {
	const result: (T | undefined)[] = [...messages];
	let inputStart = 0;
	for (const [index, message] of messages.entries()) {
		const answer = asAssistant(message);
		if (answer === undefined) continue;
		if (isPolicyRefusal(answer)) {
			result[index] = undefined;
			removeInput(result, inputStart, index);
		} else if (!hasAnswered(answer)) continue;
		inputStart = index + 1;
	}
	return result;
}

/** `messages` without refused input; the same array when nothing was refused. See `replaceRefusedInput`. */
export function omitRefusedInput<T extends { role: string }>(messages: T[]): T[] {
	const refused = messages.some((message) => {
		const answer = asAssistant(message);
		return answer !== undefined && isPolicyRefusal(answer);
	});
	return refused ? replaceRefusedInput(messages).filter((message) => message !== undefined) : messages;
}

/** The role tells the type: `{ role: string }` only says that applications have roles of their own. */
function asAssistant(message: { role: string }): AssistantMessage | undefined {
	return message.role === "assistant" ? (message as AssistantMessage) : undefined;
}

/** A failed or aborted response without content says nothing about its input: the next request carries it again. */
function hasAnswered(message: AssistantMessage): boolean {
	if (message.stopReason !== "error" && message.stopReason !== "aborted") return true;
	return message.content?.some((block) => block.type !== "text" || block.text !== "") ?? false;
}

/** Take the refused input between `start` and `end` out of `messages`. */
function removeInput<T extends { role: string }>(messages: (T | undefined)[], start: number, end: number): void {
	const roles = new Set(messages.slice(start, end).map((message) => message?.role));
	const customIsInput = !roles.has("user") && !roles.has("bashExecution") && !roles.has("toolResult");
	for (let index = start; index < end; index++) {
		const message = messages[index];
		if (message === undefined) continue;
		if (message.role === "user" || message.role === "bashExecution" || (message.role === "custom" && customIsInput)) {
			messages[index] = undefined;
		} else if (message.role === "toolResult") {
			const content: TextContent[] = [{ type: "text", text: REFUSED_TOOL_RESULT_TEXT }];
			messages[index] = { ...message, content };
		}
	}
}
