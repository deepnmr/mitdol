// A content search above the credential files is allowed; the files' content never reaches its result.

import { linkSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createGrepTool } from "../../src/core/tools/grep.ts";
import { protectFromSearch, SEARCH_EXCLUSION_NOTICE } from "../../src/layers/search-exclusions.ts";

const SECRET = "grep-canary-51c7e2a9";
let home: string;
let auth: string;

async function grep(args: {
	pattern: string;
	path: string;
	glob?: string;
	context?: number;
	limit?: number;
}): Promise<string> {
	const result = await createGrepTool(home).execute("call", args);
	return result.content.map((part) => (part.type === "text" ? part.text : "")).join("\n");
}

beforeEach(() => {
	home = realpathSync(mkdtempSync(join(tmpdir(), "grep-exclusion-")));
	// The agent folder is a hidden folder, as the real one is.
	mkdirSync(join(home, ".engine", "agent"), { recursive: true });
	auth = join(home, ".engine", "agent", "auth.json");
	writeFileSync(auth, JSON.stringify({ provider: { type: "api_key", key: SECRET } }));
	mkdirSync(join(home, "project"));
	writeFileSync(join(home, "project", "notes.txt"), `a note that mentions key rotation\nanother line with key\n`);
	protectFromSearch([auth, join(home, ".engine", "agent", "mcp-auth.json")]);
});

afterEach(() => {
	rmSync(home, { recursive: true, force: true });
});

describe("content search above the credential files", () => {
	it("gives byte-identical output whether the credential contains the pattern or not", async () => {
		const before = await grep({ pattern: "key", path: home, limit: 1 });
		writeFileSync(auth, "absent-pattern\n".repeat(200));
		const after = await grep({ pattern: "key", path: home, limit: 1 });
		expect(after).toBe(before);
		expect(after).toContain(SEARCH_EXCLUSION_NOTICE);
	});

	it("reports protected scope even when no credential content matches", async () => {
		const output = await grep({ pattern: "pattern-that-does-not-occur", path: home });
		expect(output).toBe(`No matches found\n\n[${SEARCH_EXCLUSION_NOTICE}]`);
	});

	it("searches the home folder, finds ordinary files, and leaves the credential file out", async () => {
		const output = await grep({ pattern: "key", path: home });
		expect(output).toContain("project/notes.txt");
		expect(output).not.toContain(SECRET);
		expect(output).not.toContain("auth.json");
		expect(output).toContain(SEARCH_EXCLUSION_NOTICE);
	});

	it("leaves it out when the search is aimed at the agent folder or at a glob naming the file", async () => {
		for (const args of [
			{ pattern: "key", path: join(home, ".engine", "agent") },
			{ pattern: "key", path: home, glob: "**/auth.json" },
			{ pattern: SECRET.slice(0, 8), path: home, context: 3 },
		]) {
			const output = await grep(args);
			expect(output, JSON.stringify(args)).not.toContain(SECRET);
			expect(output, JSON.stringify(args)).toContain(SEARCH_EXCLUSION_NOTICE);
		}
	});

	it("leaves it out under another name: a hard link and a symbolic link", async () => {
		mkdirSync(join(home, "elsewhere"));
		linkSync(auth, join(home, "elsewhere", "innocent.txt"));
		symlinkSync(auth, join(home, "elsewhere", "pointer.json"));
		const all = await grep({ pattern: "key", path: join(home, "elsewhere") });
		expect(all).not.toContain(SECRET);
		// Aimed straight at each name.
		for (const name of ["innocent.txt", "pointer.json"]) {
			const direct = await grep({ pattern: "key", path: join(home, "elsewhere", name) });
			expect(direct, name).not.toContain(SECRET);
		}
	});

	it("covers a credential file created after it was named", async () => {
		const later = join(home, ".engine", "agent", "mcp-auth.json");
		writeFileSync(later, JSON.stringify({ server: { token: SECRET } }));
		const output = await grep({ pattern: "token", path: home });
		expect(output).not.toContain(SECRET);
	});

	it("says nothing about exclusion when the search does not cover a credential file", async () => {
		const output = await grep({ pattern: "key", path: join(home, "project") });
		expect(output).toContain("notes.txt");
		expect(output).not.toContain(SEARCH_EXCLUSION_NOTICE);
	});
});
