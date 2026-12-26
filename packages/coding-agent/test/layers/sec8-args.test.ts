// Restrictions on the arguments of added tools: limits, object keys, bare names and path spellings; linked skills.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CONFIG_DIR_NAME } from "../../src/config.ts";
import type { ExtensionContext } from "../../src/core/extensions/types.ts";
import type { HostServices } from "../../src/layers/host-services.ts";
import { createPermissionGate } from "../../src/layers/permissions.ts";

const homes: string[] = [];
afterEach(() => {
	for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

function fixture() {
	const home = realpathSync(mkdtempSync(join(tmpdir(), "argument-checks-")));
	homes.push(home);
	vi.stubEnv("HOME", home);
	const agentDir = join(home, "agent");
	const cwd = join(home, "project", "src");
	const secrets = join(home, "project", "secrets");
	for (const path of [agentDir, cwd, secrets]) mkdirSync(path, { recursive: true });
	function checker(raw: unknown = {}, confirm?: () => Promise<boolean>) {
		const gate = createPermissionGate({
			agentDir,
			settings: { section: () => raw, path: join(agentDir, "engine.json"), layers: { paths: [], trusted: [] } },
			onSessionStart() {},
		} as unknown as HostServices);
		const context = {
			cwd,
			mode: confirm ? "tui" : "print",
			hasUI: !!confirm,
			ui: { confirm },
		} as unknown as ExtensionContext;
		return (toolName: string, input: Record<string, unknown>) =>
			gate.check({ type: "tool_call", toolCallId: "check", toolName, input }, context);
	}
	return { home, agentDir, cwd, secrets, checker };
}

const rule = (match: string, action = "deny", tool = "*") => ({ rules: [{ tool, match, action }] });

describe("arguments that cannot be checked completely (103-1, 226-1)", () => {
	const nested = (depth: number, leaf: unknown) => ({
		value: Array.from({ length: depth }).reduce<unknown>((inner) => [inner], leaf),
	});
	const distinct = (count: number) => Array.from({ length: count }, (_, index) => `word ${index}`);

	it("applies the strictest restriction for the tool past the depth limit", async () => {
		const { checker } = fixture();
		const check = checker(rule("/work/secrets/*"));
		expect(await check("layer_read", nested(63, "word"))).toBeUndefined();
		expect(await check("layer_read", nested(63, []))).toBeUndefined();
		for (const leaf of ["/work/secrets/x", "word", { word: 1 }]) {
			const reason = (await check("layer_read", nested(64, leaf)))?.reason;
			expect(reason).toContain("rule [0] (deny)");
			expect(reason).toContain("could not be checked completely");
		}
	});

	it("counts distinct strings, so repeated filler hides nothing and refuses nothing", async () => {
		const { checker } = fixture();
		const check = checker(rule("/work/secrets/*"));
		const filler = Array<string>(20_000).fill("a");
		expect(await check("layer_read", { value: filler })).toBeUndefined();
		const found = await check("layer_read", { value: [...filler, "/work/secrets/x"] });
		expect(found?.reason).toBe("Permission denied for layer_read by rule [0] (deny)");
		// The key "value" is the 10000th string.
		expect(await check("layer_read", { value: distinct(9999) })).toBeUndefined();
		const reason = (await check("layer_read", { value: distinct(10_000) }))?.reason;
		expect(reason).toContain("could not be checked completely");
		for (const value of [
			["/work/secrets/x", ...distinct(10_000)],
			[...distinct(10_000), "/work/secrets/x"],
		])
			expect((await check("layer_read", { value }))?.block).toBe(true);
	});

	it("asks under an ask rule and leaves tools without a pattern restriction alone", async () => {
		const { checker } = fixture();
		const deep = nested(64, "word");
		const confirm = vi.fn(async () => true);
		expect(await checker(rule("/work/secrets/*", "ask"), confirm)("layer_read", deep)).toBeUndefined();
		expect(confirm).toHaveBeenCalledTimes(1);
		expect((await checker(rule("/work/secrets/*", "ask"))("layer_read", deep))?.reason).toContain("(ask)");
		for (const raw of [{}, rule("/work/secrets/*", "deny", "other_*"), rule("*", "allow")])
			expect(await checker(raw)("layer_read", deep)).toBeUndefined();
		const both = checker({ rules: [...rule("/a/*", "ask").rules, ...rule("/b/*").rules] }, confirm);
		expect((await both("layer_read", deep))?.reason).toContain("rule [1] (deny)");
	});
});

describe("argument spellings", () => {
	it("103-2 compares object keys like values, and never for an allow", async () => {
		const { secrets, checker } = fixture();
		const match = join(secrets, "*");
		for (const action of ["deny", "ask"]) {
			const check = checker(rule(match, action));
			for (const key of [join(secrets, "x"), "../secrets/x"])
				expect.soft((await check("layer_write", { files: { [key]: "text" } }))?.reason, key).toContain(action);
			expect(await check("layer_write", { files: { "../public/x": "text" } })).toBeUndefined();
			// The index of a list entry is not a key.
			expect(await checker(rule("0", action))("layer_write", { files: ["text"] })).toBeUndefined();
		}
		const allow = checker({ default: "deny", ...rule(match, "allow") });
		expect((await allow("layer_write", { [join(secrets, "x")]: 1 }))?.block).toBe(true);
	});

	it("104-1 resolves a bare name that exists in the working folder", async () => {
		const { cwd, secrets, checker } = fixture();
		writeFileSync(join(cwd, "notes.txt"), "");
		symlinkSync(join(secrets, "one"), join(cwd, "alias"));
		const own = checker(rule(join(cwd, "*")));
		expect((await own("layer_read", { a: "notes.txt" }))?.block).toBe(true);
		const linked = checker(rule(join(secrets, "*")));
		expect((await linked("layer_read", { a: ["alias"] }))?.block).toBe(true);
		for (const a of ["plain words", "absent.txt", "", "a\0b", "x".repeat(5000)])
			expect.soft(await own("layer_read", { a }), a.slice(0, 20)).toBeUndefined();
	});

	it("104-1 resolves a bare name that does not exist yet when its field names a path", async () => {
		const { cwd, checker } = fixture();
		const check = checker(rule(join(cwd, "*")));
		for (const input of [
			{ path: "new.txt" },
			{ outputFile: "new.txt" },
			{ file_name: "new.txt" },
			{ target: { paths: [["new.txt"]] } },
			{ files: { "new.txt": "text" } },
		])
			expect.soft((await check("layer_write", input))?.block, JSON.stringify(input)).toBe(true);
		for (const input of [{ profile: "new.txt" }, { title: "new.txt" }, { path: "https://example.com/a" }])
			expect.soft(await check("layer_write", input), JSON.stringify(input)).toBeUndefined();
	});

	it("104-2 reads the file scheme in any case", async () => {
		const { cwd, secrets, checker } = fixture();
		symlinkSync(secrets, join(cwd, "link"), "dir");
		const check = checker(rule(join(secrets, "*")));
		for (const scheme of ["file", "FILE", "File"]) {
			for (const path of [join(secrets, "a%62"), join(cwd, "link", "x")])
				expect.soft((await check("layer_read", { a: `${scheme}://${path}` }))?.block, scheme).toBe(true);
		}
		expect(await check("layer_read", { a: `HTTPS://example.com${secrets}/x` })).toBeUndefined();
		expect(await check("layer_read", { a: "FILE://%zz" })).toBeUndefined();
	});

	it("104-3 normalizes long paths and follows names that hold a line break", async () => {
		const { cwd, secrets, checker } = fixture();
		symlinkSync(secrets, join(cwd, "two\nlines"), "dir");
		const check = checker(rule(join(secrets, "*")));
		for (const a of [`${"./".repeat(3000)}../secrets/x`, "two\nlines/x", `${"./".repeat(3000)}two\nlines/x`])
			expect.soft((await check("layer_read", { a }))?.block, JSON.stringify(a.slice(-20))).toBe(true);
		// The documented contract: a value that cannot be looked up is no reason to refuse the call.
		for (const a of [`/${"x".repeat(5000)}`, "first/second\nthird"])
			expect(await check("layer_read", { a })).toBeUndefined();
	});
});

describe("skill review", () => {
	it("086-1 asks for skills in the config folder of a folder below, not for other files there", async () => {
		const { cwd, checker } = fixture();
		const check = checker(rule("*", "allow"));
		for (const base of ["sub", "a/b"]) {
			const folder = join(cwd, base, CONFIG_DIR_NAME);
			for (const path of [join(folder, "skills", "x", "SKILL.md"), join(folder, "SKILLS", "x.md")])
				expect
					.soft((await check("write", { path, content: "" }))?.reason, path)
					.toContain("instruction file (ask)");
			// Owner decision 151-3: below the working folder only skills and settings ask.
			for (const name of ["note.md", "skills-old/x.md", "prompts/x.md"])
				expect.soft(await check("write", { path: join(folder, name), content: "" }), name).toBeUndefined();
			const path = join(folder, "skills", "x", "SKILL.md");
			expect(await checker(rule(path, "allow", "write"))("write", { path, content: "" })).toBeUndefined();
		}
	});

	it("087-1 asks for the real place of a skill linked into a skills folder", async () => {
		const { home, agentDir, cwd, checker } = fixture();
		const docs = join(cwd, "docs");
		const skills = join(cwd, ".agents", "skills");
		for (const path of [join(skills, "group"), join(agentDir, "skills"), join(docs, "one"), join(docs, "deep")])
			mkdirSync(path, { recursive: true });
		symlinkSync(join(docs, "one"), join(skills, "one"), "dir");
		symlinkSync(join(docs, "deep"), join(skills, "group", "deep"), "dir");
		symlinkSync(join(home, "elsewhere"), join(docs, "deep", "further"), "dir");
		symlinkSync(join(docs, "missing.md"), join(agentDir, "skills", "missing.md"));
		// Links that lead back or nowhere end the walk.
		symlinkSync(skills, join(docs, "deep", "back"), "dir");
		symlinkSync("loop", join(skills, "loop"));
		const check = checker(rule("*", "allow"));
		for (const path of [
			join(docs, "one", "SKILL.md"),
			join(docs, "deep", "x", "SKILL.md"),
			join(home, "elsewhere", "SKILL.md"),
			join(docs, "missing.md"),
		]) {
			expect.soft((await check("write", { path, content: "" }))?.reason, path).toContain("instruction file (ask)");
			expect(await checker(rule(path, "allow", "write"))("write", { path, content: "" })).toBeUndefined();
		}
		expect(await check("write", { path: join(docs, "other.md"), content: "" })).toBeUndefined();
	});
});

describe("owner decisions that stay", () => {
	it('081-1, 183-1 a rule for tool "*" alone does not ask for a computed command name', async () => {
		const { checker } = fixture();
		const command = "c=echo; $c hi";
		expect(await checker(rule("rm*"))("bash", { command })).toBeUndefined();
		expect((await checker(rule("rm*", "deny", "bash"))("bash", { command }))?.block).toBe(true);
	});

	it("088-1 a configured extension inside the working folder is edited without a question", async () => {
		const { agentDir, cwd, home, checker } = fixture();
		const extensions = [join(cwd, "own"), join(home, "outside")];
		writeFileSync(join(agentDir, "settings.json"), JSON.stringify({ extensions }));
		const check = checker();
		expect(await check("write", { path: join(extensions[0], "index.ts"), content: "" })).toBeUndefined();
		const reason = (await check("write", { path: join(extensions[1], "index.ts"), content: "" }))?.reason;
		expect(reason).toContain("configured file (ask)");
	});
});
