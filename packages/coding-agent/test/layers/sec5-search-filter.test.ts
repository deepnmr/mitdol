// vitest: isolated (the layer host registers credential identities and process listeners)
import { linkSync, mkdirSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createFindToolDefinition } from "../../src/core/tools/find.ts";
import { createGrepToolDefinition } from "../../src/core/tools/grep.ts";
import { createLsToolDefinition } from "../../src/core/tools/ls.ts";
import { searchExclusions } from "../../src/layers/search-exclusions.ts";
import { hostSession } from "./support/host-session.ts";

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
	while (cleanups.length) await cleanups.pop()?.();
});
const notice = "Results were left out by permission rules";
const patterns = [
	{ tool: "read", match: "*/.ssh/*", action: "deny" },
	{ tool: "read", match: "*.pem", action: "deny" },
	{ tool: "read", match: "*.ask", action: "ask" },
];

async function tree(rules: { tool: string; match?: string; action: string }[] = patterns) {
	const host = await hostSession([], { permissions: { rules } });
	cleanups.push(host.close);
	const root = join(host.dir, "work");
	const mid = join(root, "middle");
	mkdirSync(join(mid, ".ssh"), { recursive: true });
	for (const name of [
		"top.pem",
		"middle/a.pem",
		"middle/.ssh/private",
		"middle/.ssh/deep.pem",
		"middle/b.ask",
		"middle/z.txt",
	]) {
		writeFileSync(join(root, name), "marker\n");
	}
	const ctx = host.session.extensionRunner.createToolContext("search", undefined);
	const grep = (path: string, glob?: string) =>
		createGrepToolDefinition(root).execute(
			"search",
			{ path, pattern: "marker", glob, limit: 1, context: 2 },
			undefined,
			undefined,
			ctx,
		);
	const find = (path: string, pattern = "*", limit = 20) =>
		createFindToolDefinition(root).execute("search", { path, pattern, limit }, undefined, undefined, ctx);
	const ls = (path: string, limit = 20) =>
		createLsToolDefinition(root).execute("search", { path, limit }, undefined, undefined, ctx);
	return { host, root, mid, grep, find, ls };
}

function text(result: { content: { type: string; text?: string }[] }) {
	return result.content.map((part) => part.text).join("\n");
}

describe("per-session result permissions", () => {
	it("pins the grep root before a link changes and excludes credential targets before spawning", async () => {
		const { host, mid } = await tree([]);
		const credential = join(host.dir, "models.json");
		writeFileSync(credential, "marker");
		const alias = join(host.dir, "link");
		symlinkSync(mid, alias);
		const scoped = searchExclusions("grep", alias, host.session.sessionManager);
		unlinkSync(alias);
		symlinkSync(host.dir, alias);
		expect(scoped.root).toBe(mid);
		const args = ["--glob", "models.json"];
		const plan = searchExclusions("grep", alias, host.session.sessionManager);
		plan.restrictGrep(args);
		expect(args).toContain("--no-follow");
		expect(args).toContain("!/models.json");
		expect(plan.excludes("models.json")).toBe(true);
	});

	it("filters at all depths before limits, including glob and context, without reporting whether a denied file matched", async () => {
		const { root, mid, grep, ls, find } = await tree();
		for (const path of [root, mid]) {
			const visible = await grep(path);
			expect(text(visible)).toContain("z.txt:1: marker");
			expect(text(visible).split(notice)).toHaveLength(2);
			expect(visible.details).toBeUndefined();
			const names = await find(path, "*.*", 1);
			expect(text(names)).toContain(notice);
			expect(text(names)).not.toMatch(/\.pem|\.ask|private/u);
			expect(text(await find(path, "*.pem"))).toBe(`No files found matching pattern\n\n[${notice}]`);
		}
		const list = await ls(mid, 2);
		expect(list.details).toBeUndefined();
		expect(text(list)).toBe(`.ssh/\nz.txt\n\n[${notice}]`);
		expect(text(await ls(join(mid, ".ssh")))).toBe(`(empty directory)\n\n[${notice}]`);
		const before = await grep(mid);
		const named = await grep(mid, ".ssh/private");
		expect(text(named)).toBe(`No matches found\n\n[${notice}]`);
		writeFileSync(join(mid, ".ssh/private"), "unrelated");
		expect(await grep(mid)).toEqual(before);
		expect(await grep(mid, ".ssh/private")).toEqual(named);
	});

	it("checks both link spellings, but a path rule does not name a hard link", async () => {
		const { mid, root, grep, find, ls } = await tree();
		symlinkSync(join(mid, ".ssh"), join(root, "alias"));
		symlinkSync(join(mid, "a.pem"), join(mid, "linked"));
		symlinkSync(join(mid, "z.txt"), join(mid, "alias.pem"));
		for (const result of [
			await grep(join(root, "alias")),
			await find(join(root, "alias")),
			await ls(join(root, "alias")),
			await find(mid),
			await ls(mid),
		]) {
			expect(text(result)).not.toMatch(/linked|private|\.pem/u);
			expect(text(result)).toContain(notice);
		}
		linkSync(join(mid, "a.pem"), join(mid, "other"));
		expect(text(await grep(mid, "other"))).toContain("other:1: marker");
		expect(text(await find(mid, "other"))).toContain("other");
		expect(text(await ls(mid))).toContain("other");
	});
	it("keeps tool-specific restrictions local, covers wildcard tools, and uses scope even with no matches", async () => {
		const { mid, grep, find, ls } = await tree([
			{ tool: "grep", match: "*.txt", action: "deny" },
			{ tool: "*", match: "*.pem", action: "ask" },
		]);
		expect(text(await grep(mid, "*.txt"))).not.toContain("marker");
		expect(text(await grep(mid, "absent"))).toContain(notice);
		for (const result of [await find(mid), await ls(mid)]) {
			expect(text(result)).toContain("z.txt");
			expect(text(result)).not.toContain(".pem");
		}
		const outside = await tree([{ tool: "read", match: join(mid, "*"), action: "deny" }]);
		expect(text(await outside.grep(outside.mid, "a.pem"))).toBe("a.pem:1: marker");
		// Starting a second host must not replace the first host's rule set.
		expect(text(await grep(mid, "*.txt"))).not.toContain("marker");
	});

	it("does not count hidden names toward fd limits", async () => {
		const { mid, find } = await tree();
		const files = await find(mid, "*.{pem,ask,txt}", 1);
		expect(text(files)).toBe(`z.txt\n\n[${notice}]`);
		expect(files.details).toBeUndefined();
	});

	it("withholds credentials by identity even without rules", async () => {
		const { host, mid, grep, find, ls } = await tree([]);
		mkdirSync(join(host.dir, "opened-tokens"), { recursive: true });
		for (const name of ["models.json", "opened-tokens/example.token"]) {
			const path = join(host.dir, name);
			writeFileSync(path, "marker");
			linkSync(path, join(mid, `${name.split("/").pop()}.hidden`));
		}
		for (const result of [await grep(mid, "*.hidden"), await find(mid), await ls(mid)]) {
			expect(text(result)).not.toContain(".hidden");
			expect(text(result)).not.toContain(notice);
		}
	});
});
