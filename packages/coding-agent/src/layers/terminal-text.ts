// Plain text crossing from a layer to the terminal is bounded and cannot carry terminal or invisible controls.

/** Removes terminal controls and invisible formatting, retaining only newline and tab among controls. */
export function cleanForTerminal(text: string, limit: number): string {
	let result = "";
	// A prefix made entirely of discarded characters must not force an unbounded scan.
	const scanLimit = Math.min(text.length, limit * 16);
	let index = 0;
	for (; index < scanLimit; ) {
		const point = text.codePointAt(index)!;
		const character = String.fromCodePoint(point);
		if (
			character !== "\n" &&
			character !== "\t" &&
			/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u.test(character)
		) {
			index += character.length;
			continue;
		}
		if (result.length + character.length > limit) break;
		result += character;
		index += character.length;
		if (result.length === limit) break;
	}
	if (index === text.length) return result;
	const marker = "[truncated]";
	let end = Math.max(0, limit - marker.length);
	if (end > 0 && /[\uD800-\uDBFF]/u.test(result[end - 1] ?? "")) end--;
	return `${result.slice(0, end)}${marker.slice(0, limit)}`;
}
