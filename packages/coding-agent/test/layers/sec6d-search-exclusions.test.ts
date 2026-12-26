// A running search must not depend on a token snapshot taken before enumeration.
// vitest: isolated (credential identities outlive individual searches)
import { linkSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { createFindTool } from "../../src/core/tools/find.ts";
import { createLsTool } from "../../src/core/tools/ls.ts";
import type { HostServices } from "../../src/layers/host-services.ts";
import { createPermissionGate } from "../../src/layers/permissions.ts";
import { protectCredentials, SEARCH_EXCLUSION_NOTICE, searchExclusions } from "../../src/layers/search-exclusions.ts";

it("127-1 excludes newly created token descendants under an aliased agent and late hard links", () => {
	const root = realpathSync(mkdtempSync(join(tmpdir(), "late-tokens-")));
	try {
		const agent = join(root, "agent");
		const alias = join(root, "alias");
		mkdirSync(agent);
		symlinkSync(agent, alias, "dir");
		protectCredentials([alias]);
		const filter = searchExclusions("grep", root, undefined);
		const tokens = join(agent, "opened-tokens");
		const nested = join(tokens, "session", "private");
		mkdirSync(join(tokens, "session"), { recursive: true });
		mkdirSync(join(tokens, "session", "deeper"));
		writeFileSync(nested, "secret");
		writeFileSync(join(tokens, "new"), "secret");
		linkSync(join(tokens, "new"), join(root, "hard-link"));
		linkSync(nested, join(root, "nested-link"));
		writeFileSync(join(agent, "normal"), "public");
		expect.soft(filter.excludes(nested)).toBe(true);
		expect.soft(filter.excludes("hard-link")).toBe(true);
		expect.soft(filter.excludes("nested-link")).toBe(true);
		expect
			.soft(searchExclusions("ls", join(tokens, "session", "deeper"), undefined).notices)
			.toContain(SEARCH_EXCLUSION_NOTICE);
		expect(filter.excludes(join(agent, "normal"))).toBe(false);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

it("R6-REG-1 keeps remote glob names and requests one past the limit with credentials registered", async () => {
	const root = realpathSync(mkdtempSync(join(tmpdir(), "remote-find-")));
	try {
		const agentDir = join(root, "agent");
		mkdirSync(join(agentDir, "opened-tokens"), { recursive: true });
		const auth = join(agentDir, "auth.json");
		writeFileSync(auth, "secret");
		protectCredentials([agentDir]);
		const cwd = join(root, "remote");
		const requested: number[] = [];
		const run = async (names: string[], limit: number) => {
			const tool = createFindTool(cwd, {
				operations: {
					exists: () => true,
					glob: (_, __, options) => {
						requested.push(options.limit);
						return names.slice(0, options.limit);
					},
				},
			});
			const result = await tool.execute("remote-find", { pattern: "*", limit });
			return result.content[0];
		};
		const names = ["a.txt", "b.txt"];
		expect.soft(await run(names, 2)).toEqual({ type: "text", text: "a.txt\nb.txt" });
		expect.soft(await run(names, 0)).toEqual({ type: "text", text: "a.txt\n\n[1 results limit reached]" });
		expect.soft(requested).toEqual([3, 2]);
		// Protected names used up the first request, so a second one asks for more.
		expect(await run([auth, join(agentDir, "models.json"), ...names], 2)).toEqual({
			type: "text",
			text: "a.txt\nb.txt",
		});
		expect(requested).toEqual([3, 2, 3, 6]);
		// A remote listing: the names do not exist here, and a name that is the credential path text stays out.
		const list = createLsTool(cwd, {
			operations: {
				exists: () => true,
				stat: (path) => ({ isDirectory: () => path === cwd || path === agentDir }),
				readdir: (dir) => (dir === agentDir ? ["models.json", "notes.txt"] : names),
			},
		});
		expect((await list.execute("remote-ls", {})).content[0]).toEqual({ type: "text", text: "a.txt\nb.txt" });
		const listed = (await list.execute("remote-ls", { path: agentDir })).content[0];
		expect(listed).toEqual({ type: "text", text: `notes.txt\n\n[${SEARCH_EXCLUSION_NOTICE}]` });
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

it("R6-REG-1 judges a listed name that is not on this disk by its text, and drops lookup errors", () => {
	const root = realpathSync(mkdtempSync(join(tmpdir(), "remote-search-")));
	try {
		const agentDir = join(root, "agent");
		mkdirSync(join(agentDir, "opened-tokens"), { recursive: true });
		writeFileSync(join(agentDir, "auth.json"), "secret");
		linkSync(join(agentDir, "auth.json"), join(root, "hard"));
		symlinkSync(agentDir, join(root, "alias"), "dir");
		symlinkSync("loop", join(root, "loop"));
		const rules = ["deny", "ask"].map((action) => ({ tool: "read", action, match: join(root, action) }));
		const gate = createPermissionGate({
			agentDir,
			settings: { section: () => ({ rules }), layers: { paths: [], trusted: [] } },
		} as unknown as HostServices);
		const session = {};
		gate.registerSearch(session);
		const find = searchExclusions("find", root, session);
		const ls = searchExclusions("ls", root, session);
		expect(find.notices).toContain(SEARCH_EXCLUSION_NOTICE);
		// Names a custom find operation or a listing gives: a protected path text, a name under the token folder,
		// a read rule's path, an existing hard link of a credential and a name that cannot be looked up stay out.
		for (const left of [(name: string) => !find.keepsListed(name), ls.excludes]) {
			for (const name of [
				"agent/models.json",
				"alias/models.json",
				"agent/opened-tokens/missing",
				"deny",
				"ask",
				"hard",
				"loop",
			]) {
				expect.soft(left(name), name).toBe(true);
			}
			expect(left("remote/other.txt")).toBe(false);
		}
		// What ripgrep or fd read from this disk and cannot be looked up any more is dropped.
		expect(find.excludes("remote/other.txt")).toBe(true);
		expect(searchExclusions("grep", root, session).excludes("remote/other.txt")).toBe(true);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});
