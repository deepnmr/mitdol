// The language the user writes in, kept with a compaction summary: the summary itself is built from an English template.

import type { AgentMessage } from "@earendil-works/pi-agent-core";
import { contentText } from "@earendil-works/pi-ai";

/** How many of the newest user messages decide. */
const MESSAGES_READ = 5;
/** Share of the words a script needs to decide the language; technical requests mix in many Latin names. */
const SCRIPT_SHARE = 0.3;
/** Characters counted as one word in scripts written without spaces. */
const CHARS_PER_UNSPACED_WORD = 2;

/** Scripts that name a language. Those shared by several languages (Latin, Cyrillic, Arabic) are left to the summary. */
const SCRIPTS = [
	{ language: "Korean", pattern: /\p{Script=Hangul}/gu, spaced: true },
	{ language: "Japanese", pattern: /[\p{Script=Hiragana}\p{Script=Katakana}]/gu, spaced: false },
	{ language: "Chinese", pattern: /\p{Script=Han}/gu, spaced: false },
	{ language: "Thai", pattern: /\p{Script=Thai}/gu, spaced: false },
	{ language: "Greek", pattern: /\p{Script=Greek}/gu, spaced: true },
	{ language: "Hebrew", pattern: /\p{Script=Hebrew}/gu, spaced: true },
] as const;

type Language = (typeof SCRIPTS)[number]["language"];

const NOTE = /\n*<user-language>\n(\w+)\b[^<]*<\/user-language>/g;

/** What the user's messages say about their language; `unknown` when they hold no words of their own. */
export type UserLanguage = { kind: "named"; language: string } | { kind: "other" } | { kind: "unknown" };

/** Reads the language from the newest user messages, one line of each, so pasted text does not outweigh the request. */
export function readUserLanguage(messages: readonly AgentMessage[]): UserLanguage {
	const words = new Map<Language, number>();
	let otherWords = 0;
	let read = 0;
	for (let index = messages.length - 1; index >= 0 && read < MESSAGES_READ; index--) {
		const message = messages[index];
		if (message.role !== "user") continue;
		const line = requestLine(contentText(message.content));
		if (line === undefined) continue;
		read++;
		for (const word of line.split(/\s+/)) {
			const script = SCRIPTS.find(({ pattern }) => word.search(pattern) !== -1);
			if (script) {
				const count = script.spaced ? 1 : (word.match(script.pattern)?.length ?? 0) / CHARS_PER_UNSPACED_WORD;
				words.set(script.language, (words.get(script.language) ?? 0) + count);
			} else if (/\p{L}/u.test(word)) {
				otherWords++;
			}
		}
	}
	// Japanese is written with kana and Han characters together.
	const kana = words.get("Japanese");
	if (kana !== undefined) {
		words.set("Japanese", kana + (words.get("Chinese") ?? 0));
		words.delete("Chinese");
	}
	const total = [...words.values()].reduce((sum, count) => sum + count, otherWords);
	if (total === 0) return { kind: "unknown" };
	const [language, count] = [...words].sort((a, b) => b[1] - a[1])[0] ?? [undefined, 0];
	return language !== undefined && count >= total * SCRIPT_SHARE ? { kind: "named", language } : { kind: "other" };
}

/** The first line of a message with two words of its own, else all such lines; undefined when it has no words. */
function requestLine(text: string): string | undefined {
	const lines = text
		.replace(/```[\s\S]*?(?:```|$)/g, " ")
		.replace(/<([A-Za-z][\w-]*)\b[^<>]*>[\s\S]*?<\/\1>/g, " ")
		.replace(/`[^`\n]*`|\bhttps?:\/\/\S+/g, " ")
		.split("\n")
		.filter(
			(line) =>
				/\p{L}/u.test(line) && !/^\s*(?:>|at\s|\[|\d{4}-\d{2}-\d{2}|[\w$.]*(?:Error|Exception)\b)/.test(line),
		);
	return lines.find((line) => (line.match(/\p{L}[^\s]*/gu)?.length ?? 0) >= 2) ?? (lines.join(" ") || undefined);
}

/** Takes the language note out of an earlier summary, so the model does not copy it into the next one. */
export function splitUserLanguageNote(summary: string): { summary: string; language: UserLanguage } {
	const language = [...summary.matchAll(NOTE)].at(-1)?.[1];
	return {
		summary: summary.replace(NOTE, ""),
		language: language === undefined ? { kind: "unknown" } : { kind: "named", language },
	};
}

/** The note appended to a summary; nothing when no language could be named. */
export function formatUserLanguageNote(language: UserLanguage): string {
	if (language.kind !== "named") return "";
	return `\n\n<user-language>\n${language.language}: the user wrote in it up to here. Keep replying in the language the user writes in or asked for, not in the language of this summary.\n</user-language>`;
}
