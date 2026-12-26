// Protected identities survive credential rotation and disappearances during search.
import { linkSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { isProtectedFromSearch, protectFromSearch } from "../../src/layers/search-exclusions.ts";

it("drops a result whose path disappeared after ripgrep read it", () => {
	const dir = mkdtempSync(join(tmpdir(), "search-race-"));
	try {
		const auth = join(dir, "auth.json");
		writeFileSync(auth, "credential");
		protectFromSearch([auth]);
		const alias = join(dir, "disappeared-result");
		linkSync(auth, alias);
		rmSync(alias);
		expect(isProtectedFromSearch(alias)).toBe(true);
		rmSync(auth);
		expect(isProtectedFromSearch(auth)).toBe(true);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

it("keeps previously observed credential inodes protected after rotation", () => {
	const dir = mkdtempSync(join(tmpdir(), "search-rotation-"));
	try {
		const auth = join(dir, "auth.json");
		const link = join(dir, "old-credential");
		writeFileSync(auth, "credential");
		protectFromSearch([auth]);
		linkSync(auth, link);
		const replacement = join(dir, "new");
		writeFileSync(replacement, "replacement");
		renameSync(replacement, auth);
		const current = join(dir, "new-credential");
		linkSync(auth, current);
		expect(isProtectedFromSearch(current)).toBe(true);
		expect(isProtectedFromSearch(link)).toBe(true);
		expect(isProtectedFromSearch(auth)).toBe(true);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
