// A reused token listing still recognizes a protected file under a hard link made later, and a late token.
// vitest: isolated (credential identities and folders outlive individual searches)
import { linkSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { protectCredentials, searchExclusions } from "../../src/layers/search-exclusions.ts";

const roots: string[] = [];
afterEach(() => {
	vi.useRealTimers();
	for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function tree() {
	const root = realpathSync(mkdtempSync(join(tmpdir(), "search-links-")));
	roots.push(root);
	const agentDir = join(root, "agent");
	const work = join(root, "work");
	const tokens = join(agentDir, "opened-tokens");
	mkdirSync(tokens, { recursive: true });
	mkdirSync(work);
	return { agentDir, work, tokens };
}

it("115-1 leaves out a hard link made after the listing was cached", () => {
	const { agentDir, work, tokens } = tree();
	const files = [join(agentDir, "auth.json"), join(tokens, "one.token")];
	for (const file of files) writeFileSync(file, "inert");
	writeFileSync(join(work, "open"), "");
	// Past the time stamp margin, so that the listing is reused while no watched folder changes.
	vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 60_000 });
	protectCredentials([agentDir]);
	const filter = searchExclusions("grep", work, undefined);
	expect(filter.excludes("open")).toBe(false);
	for (const [index, file] of files.entries()) {
		linkSync(file, join(work, `late-${index}`));
		expect(filter.excludes(`late-${index}`)).toBe(true);
	}
	expect(filter.excludes("open")).toBe(false);
});

it("117-1 filters a token folder that was empty at setup, without a policy or any credential file", () => {
	const { agentDir, tokens } = tree();
	protectCredentials([agentDir]);
	for (const tool of ["grep", "find", "ls"] as const) {
		const filter = searchExclusions(tool, agentDir, undefined);
		expect(filter.active).toBe(true);
		writeFileSync(join(tokens, `${tool}.token`), "inert");
		expect(filter.excludes(join("opened-tokens", `${tool}.token`))).toBe(true);
	}
});
