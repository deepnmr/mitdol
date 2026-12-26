// Searches that reach an excluded folder by another spelling, or a token folder created later.
// vitest: isolated (the layer host registers credential identities and process listeners)
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import {
	createFindTool,
	createFindToolDefinition,
	createGrepTool,
	createGrepToolDefinition,
	createLsTool,
	createLsToolDefinition,
} from "../../src/core/tools/index.ts";
import { protectCredentials } from "../../src/layers/search-exclusions.ts";
import { hostSession } from "./support/host-session.ts";

type Result = { content: { type: string; text?: string }[] };
const text = (result: Result) => result.content.map((part) => part.text).join("\n");

async function searcher(rules: { tool: string; match: string; action: string }[]) {
	const host = await hostSession([], { permissions: { rules } });
	const ctx = host.session.extensionRunner.createToolContext("search", undefined);
	// A refused or missing search path is as good as an empty result: only what is shown matters.
	const shown = (result: Promise<Result>) => result.then(text, () => "refused");
	return {
		host,
		grep: (path: string) =>
			shown(createGrepToolDefinition(host.dir).execute("g", { path, pattern: "marker" }, undefined, undefined, ctx)),
		find: (path: string) =>
			shown(createFindToolDefinition(host.dir).execute("f", { path, pattern: "*" }, undefined, undefined, ctx)),
		ls: (path: string) => shown(createLsToolDefinition(host.dir).execute("l", { path }, undefined, undefined, ctx)),
	};
}

it("080-1 leaves excluded entries out when the search path is a link or is spelled in another case", async () => {
	const { host, grep, find, ls } = await searcher([{ tool: "read", match: "*/vault/*", action: "deny" }]);
	try {
		const work = join(host.dir, "work");
		mkdirSync(join(work, "vault", "deep"), { recursive: true });
		writeFileSync(join(work, "vault", "private-one"), "marker");
		writeFileSync(join(work, "vault", "deep", "private-two"), "marker");
		writeFileSync(join(work, "open"), "marker");
		symlinkSync(join(work, "vault"), join(work, "alias"));
		symlinkSync(join(work, "vault", "deep"), join(work, "inner"));
		expect(await find(work)).toContain("open");
		for (const path of ["alias", "inner", "VAULT", "Vault/deep", "Vault/DEEP", "alias/../vault"]) {
			for (const search of [grep, find, ls]) expect(await search(join(work, path)), path).not.toContain("private-");
		}
		for (const search of [grep, find]) expect(await search(join(host.dir, "WORK"))).not.toContain("private-");
	} finally {
		await host.close();
	}
});

it("173-2 withholds a token written after startup, also through a workspace link", async () => {
	const { host, grep, find, ls } = await searcher([]);
	try {
		const work = join(host.dir, "work");
		mkdirSync(work);
		writeFileSync(join(work, "open"), "marker");
		// The first search has already enumerated the token folder, which does not exist yet.
		expect(await grep(host.dir)).toContain("open:1: marker");
		const tokens = join(host.dir, "opened-tokens");
		mkdirSync(tokens);
		writeFileSync(join(tokens, "late.token"), "marker late-secret");
		symlinkSync(join(tokens, "late.token"), join(work, "file-link"));
		symlinkSync(tokens, join(work, "folder-link"));
		for (const path of [host.dir, work, tokens, join(work, "folder-link"), join(work, "file-link")]) {
			for (const search of [grep, find, ls]) {
				const result = await search(path);
				expect(result, path).not.toMatch(/late/);
			}
		}
		for (const search of [grep, find, ls]) expect(await search(work)).toContain("open");
	} finally {
		await host.close();
	}
});

it("174-1 filters a search inside the token folder without a session policy or any credential file", async () => {
	const root = realpathSync(mkdtempSync(join(tmpdir(), "sec7n-tokens-")));
	try {
		const agent = join(root, "agent");
		const tokens = join(agent, "opened-tokens");
		mkdirSync(join(tokens, "nested"), { recursive: true });
		protectCredentials([agent]);
		writeFileSync(join(tokens, "one.token"), "marker");
		writeFileSync(join(tokens, "nested", "two.token"), "marker");
		for (const path of [tokens, join(tokens, "nested")]) {
			for (const result of [
				await createGrepTool(root).execute("g", { path, pattern: "marker" }),
				await createFindTool(root).execute("f", { path, pattern: "*" }),
				await createLsTool(root).execute("l", { path }),
			]) {
				expect(text(result)).not.toMatch(/\.token|marker/);
			}
		}
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});
