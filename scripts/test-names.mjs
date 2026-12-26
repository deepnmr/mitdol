// One rule for comparing test names between two checkouts of the same tree.
// A test name can hold the address of a file inside the checkout it ran in (file:///<folder>/packages/...): the
// folder in front of "packages/" is dropped, so the same test has the same name wherever its checkout lies. An
// address that does not point into packages/ is left as it is.
export function normalizeTestName(name) {
	return normalizeTestDumps(name).replace(/file:\/\/[^\s]*?\/(packages\/[^\s]+)/g, "file:///$1");
}

/** Collapse balanced inspect dumps; short author-written literals remain exact. */
export function normalizeTestDumps(name) {
	const start = /\b([A-Za-z_$][\w$]*)\s*\{|\[Object:[^\]\n]*\](?:\s*\{)?|\{/g;
	let result = "", copied = 0;
	for (let match; (match = start.exec(name)) !== null;) {
		const opening = start.lastIndex - 1;
		if (name[opening] !== "{") {
			result += name.slice(copied, match.index) + "Object{…}";
			copied = start.lastIndex;
			continue;
		}
		const stack = ["}"];
		let quote, escaped = false, end = opening + 1;
		for (; end < name.length && stack.length > 0; end++) {
			const char = name[end];
			if (quote) {
				if (escaped) escaped = false;
				else if (char === "\\") escaped = true;
				else if (char === quote) quote = undefined;
			} else if (char === '"' || char === "'" || char === "`") quote = char;
			else if (char === "{" || char === "[") stack.push(char === "{" ? "}" : "]");
			else if (char === "}" || char === "]") {
				if (stack.pop() !== char) return name;
			}
		}
		if (stack.length > 0 || quote) return name;
		const content = name.slice(opening + 1, end - 1);
		// Real Socket names contain nested ReadableState/WritableState dumps and exceed 80 characters.
		if (content.length > 80 || /[\r\n]|\[Getter\]|\b[A-Za-z_$][\w$]*\s*\{/.test(content) || match[0].startsWith("[Object:")) {
			result += name.slice(copied, match.index) + `${match[1] ?? "Object"}{…}`;
			copied = end;
		}
		start.lastIndex = end;
	}
	return result + name.slice(copied);
}

/**
 * Refuse checkout-path collisions after removing volatile dump state, whose collisions callers count.
 */
export function claimTestKey(seen, key, original) {
	original = normalizeTestDumps(original);
	const previous = seen.get(key);
	if (previous !== undefined && previous !== original) throw new Error(`Two test names become one key after normalization: ${JSON.stringify(previous)} and ${JSON.stringify(original)}`);
	seen.set(key, original);
}
