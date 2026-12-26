// Text of foreign programs for the caller's terminal. A terminal can answer a control sequence as if someone had typed the
// answer, so no control or invisible character may reach it. The characters are those of the engine's cleanForTerminal
// (packages/coding-agent/src/layers/terminal-text.ts), shown in the notation of its visibleText (permissions.ts there).
import { StringDecoder } from "node:string_decoder";

/** Shows every control and invisible character except newline and tab as \u{hex}, and doubles backslashes. */
export function visibleText(text) {
	return text.replace(/[\\\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/gu, (char) => {
		if (char === "\\") return "\\\\";
		return char === "\n" || char === "\t" ? char : `\\u{${char.codePointAt(0).toString(16)}}`;
	});
}

/**
 * visibleText for output that arrives in chunks. Each character is judged alone, so a sequence cut between chunks cannot
 * pass; only the bytes of a cut character are held back. `end` returns them as U+FFFD and completes an unfinished line.
 */
export function visibleOutput() {
	const decoder = new StringDecoder("utf8");
	let last = "\n";
	const show = (text) => {
		last = text.at(-1) ?? last;
		return visibleText(text);
	};
	return {
		write: (chunk) => show(decoder.write(chunk)),
		end: () => show(decoder.end()) + (last === "\n" ? "" : "\n"),
	};
}
