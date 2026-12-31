// Leaves out resource settings that are no lists: package and resource discovery iterates them.

import type { Settings } from "./settings-schema.ts";

/** Settings that hold a list, and whether its entries can only be strings (`packages` also takes objects). */
const RESOURCE_LISTS = [
	["packages", false],
	["extensions", true],
	["skills", true],
	["prompts", true],
	["themes", true],
] as const satisfies readonly (readonly [keyof Settings, boolean])[];

/** Removes the malformed resource lists from settings read from a file, and returns one problem for each. */
export function removeMalformedResourceLists(settings: Settings): Error[] {
	const problems: Error[] = [];
	for (const [name, onlyStrings] of RESOURCE_LISTS) {
		// Settings are read without a schema check, so the value can be anything JSON holds.
		const value: unknown = settings[name];
		if (value === undefined) continue;
		let found: string;
		if (!Array.isArray(value)) {
			found = value === null ? "null" : typeof value;
		} else {
			const wrong = onlyStrings ? value.findIndex((entry) => typeof entry !== "string") : -1;
			if (wrong === -1) continue;
			found = `a list whose entry ${wrong + 1} is no string`;
		}
		delete settings[name];
		problems.push(
			new Error(`"${name}" must be a list${onlyStrings ? " of strings" : ""}, not ${found}; it is ignored`),
		);
	}
	return problems;
}
