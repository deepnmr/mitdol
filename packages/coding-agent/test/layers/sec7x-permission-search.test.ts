// Token listings of one search, hard links under an incomplete listing, and repeated custom find requests.
// vitest: isolated (credential identities and folders outlive individual searches)
import fs, { chmodSync, linkSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ExtensionContext, ExtensionToolContext } from "../../src/core/extensions/types.ts";
import { createFindTool, createFindToolDefinition } from "../../src/core/tools/find.ts";
import type { HostServices } from "../../src/layers/host-services.ts";
import { createPermissionGate } from "../../src/layers/permissions.ts";
import {
	protectCredentials,
	SEARCH_EXCLUSION_NOTICE,
	searchExclusions,
	TOKEN_LISTING_NOTICE,
} from "../../src/layers/search-exclusions.ts";

const cleanups: (() => void)[] = [];
afterEach(() => {
	while (cleanups.length) cleanups.pop()?.();
});

function tree() {
	const root = realpathSync(mkdtempSync(join(tmpdir(), "token-listing-")));
	cleanups.push(() => rmSync(root, { recursive: true, force: true }));
	const agentDir = join(root, "agent");
	const work = join(root, "work");
	const locked = join(agentDir, "opened-tokens", "locked");
	mkdirSync(locked, { recursive: true });
	mkdirSync(work);
	return { root, agentDir, work, locked };
}

/** Makes a folder unlistable; the folder is opened again before the tree is removed. */
function lock(folder: string) {
	chmodSync(folder, 0);
	cleanups.push(() => chmodSync(folder, 0o700));
}

function gate(agentDir: string, cwd: string, rules: unknown[] = []) {
	const instance = createPermissionGate({
		agentDir,
		settings: { section: () => ({ rules }), path: join(agentDir, "engine.json"), layers: { paths: [], trusted: [] } },
	} as unknown as HostServices);
	return (path: string, toolName = "write") =>
		instance.check({ type: "tool_call", toolCallId: "check", toolName, input: { path, content: "" } }, {
			cwd,
			mode: "print",
			hasUI: false,
		} as unknown as ExtensionContext);
}

describe("token listings", () => {
	it("173-3 refuses a write through a hard link while a token folder cannot be listed", async () => {
		const { agentDir, work, locked } = tree();
		writeFileSync(join(locked, "token"), "secret");
		linkSync(join(locked, "token"), join(work, "linked"));
		writeFileSync(join(work, "single"), "");
		lock(locked);
		const write = gate(agentDir, work);
		expect((await write(join(work, "linked")))?.reason).toContain("protected engine path");
		expect(await write(join(work, "single"))).toBeUndefined();
		expect(await write(join(work, "new"))).toBeUndefined();
		// A folder has more than one link by nature; it is no alias of a token.
		mkdirSync(join(work, "deep"));
		expect(await write(work, "ls")).toBeUndefined();
	});

	it("173-5 lists the token folders once for 1000 hard-linked results, and again after a change", () => {
		const { agentDir, work, locked } = tree();
		writeFileSync(join(locked, "token"), "secret");
		protectCredentials([agentDir]);
		for (let index = 0; index < 1000; index++) {
			const path = join(work, `file-${index}`);
			writeFileSync(path, "");
			linkSync(path, join(work, `link-${index}`));
		}
		// A listing taken right after a change is not reused (a second change could carry the same time stamp).
		vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 60_000 });
		cleanups.push(() => vi.useRealTimers());
		const filter = searchExclusions("grep", work, undefined);
		const listing = vi.spyOn(fs, "readdirSync");
		syncBuiltinESMExports();
		cleanups.push(() => {
			listing.mockRestore();
			syncBuiltinESMExports();
		});
		const listed = () => listing.mock.calls.filter(([path]) => path === locked).length;
		for (let index = 0; index < 1000; index++) expect(filter.excludes(`link-${index}`)).toBe(false);
		expect(listed()).toBeLessThanOrEqual(1);
		const before = listed();
		writeFileSync(join(locked, "late"), "secret");
		linkSync(join(locked, "late"), join(work, "late-link"));
		expect(filter.excludes("late-link")).toBe(true);
		expect(listed()).toBeGreaterThan(before);
	});

	it("173-5 says once that a token folder could not be listed", () => {
		const { agentDir, work, locked } = tree();
		protectCredentials([agentDir]);
		expect(searchExclusions("grep", work, undefined).notices).not.toContain(TOKEN_LISTING_NOTICE);
		lock(locked);
		writeFileSync(join(work, "a"), "");
		linkSync(join(work, "a"), join(work, "b"));
		const filter = searchExclusions("grep", work, undefined);
		for (const name of ["a", "b"]) expect(filter.excludes(name)).toBe(true);
		expect(filter.notices.filter((notice) => notice === TOKEN_LISTING_NOTICE)).toHaveLength(1);
	});
});

describe("custom find requests", () => {
	/** A find tool over a listed set of names; returns the text and the limits it asked for. */
	async function find(cwd: string, names: string[], limit: number, onAsk?: () => void, signal?: AbortSignal) {
		const requested: number[] = [];
		const tool = createFindTool(cwd, {
			operations: {
				exists: () => true,
				glob: (_, __, options) => {
					requested.push(options.limit);
					onAsk?.();
					return names.slice(0, options.limit);
				},
			},
		});
		const result = await tool.execute("find", { pattern: "*", limit }, signal);
		return { text: result.content[0], details: result.details, requested };
	}

	it("079-1 asks again while protected names use up the limit, and only then", async () => {
		const { agentDir, root } = tree();
		protectCredentials([agentDir]);
		const hidden = Array.from({ length: 5 }, (_, index) => join(agentDir, "opened-tokens", `t${index}`));
		const names = ["a.txt", "b.txt", "c.txt"];
		const full = await find(root, [...hidden, ...names], 2);
		expect(full.requested).toEqual([3, 6, 12]);
		expect(full.text).toEqual({
			type: "text",
			text: `a.txt\nb.txt\n\n[${SEARCH_EXCLUSION_NOTICE}. 2 results limit reached]`,
		});
		const short = await find(root, [...hidden, "a.txt"], 2);
		expect(short.requested).toEqual([3, 6, 12]);
		expect(short.text).toEqual({ type: "text", text: `a.txt\n\n[${SEARCH_EXCLUSION_NOTICE}]` });
		expect((await find(root, names, 2)).requested).toEqual([3]);
		expect((await find(root, [hidden[0], "a.txt"], 2)).requested).toEqual([3]);
	});

	it("079-1 stops after five requests and gives the ordinary limit notice", async () => {
		const { agentDir, root } = tree();
		protectCredentials([agentDir]);
		const hidden = Array.from({ length: 500 }, (_, index) => join(agentDir, "opened-tokens", `t${index}`));
		const none = await find(root, [...hidden, "a.txt"], 2);
		expect(none.requested).toEqual([3, 6, 12, 24, 48]);
		expect(none.text).toEqual({
			type: "text",
			text: `No files found matching pattern\n\n[${SEARCH_EXCLUSION_NOTICE}. 2 results limit reached]`,
		});
		expect(none.details).toEqual({ resultLimitReached: 2 });
		const one = await find(root, ["a.txt", ...hidden], 2);
		expect(one.text).toEqual({
			type: "text",
			text: `a.txt\n\n[${SEARCH_EXCLUSION_NOTICE}. 2 results limit reached]`,
		});
		const controller = new AbortController();
		let asked = 0;
		const aborted = find(root, hidden, 2, () => ++asked === 2 && controller.abort(), controller.signal);
		await expect(aborted).rejects.toThrow("Operation aborted");
		expect(asked).toBe(2);
	});

	it("079-1 the built-in find fills the limit past hidden files and keeps its notices", async () => {
		const { agentDir, root } = tree();
		for (let index = 0; index < 20; index++)
			writeFileSync(join(agentDir, "opened-tokens", `t${index}.txt`), "secret");
		for (const name of ["a.txt", "b.txt", "c.txt"]) writeFileSync(join(root, "work", name), "");
		protectCredentials([agentDir]);
		const run = async (limit: number) => {
			const result = await createFindToolDefinition(root).execute(
				"find",
				{ pattern: "*.txt", limit },
				undefined,
				undefined,
				{ cwd: root } as ExtensionToolContext,
			);
			const part = result.content[0];
			return part.type === "text" ? part.text : "";
		};
		const limited = await run(2);
		expect(limited).toMatch(/^work\/[abc]\.txt\nwork\/[abc]\.txt\n\n\[/u);
		expect(limited).toContain(`${SEARCH_EXCLUSION_NOTICE}. 2 results limit reached`);
		const all = await run(3);
		expect(all).toContain(`\n\n[${SEARCH_EXCLUSION_NOTICE}]`);
	});
});
