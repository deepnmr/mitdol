// Loader inventory, path restrictions and the text actually presented for approval.
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, sep } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CONFIG_DIR_NAME } from "../../src/config.ts";
import type { ExtensionContext } from "../../src/core/extensions/types.ts";
import { allToolNames, createEditToolDefinition, createWriteTool } from "../../src/core/tools/index.ts";
import type { HostServices } from "../../src/layers/host-services.ts";
import { createPermissionGate } from "../../src/layers/permissions.ts";
import { searchExclusions } from "../../src/layers/search-exclusions.ts";

const roots: string[] = [];
afterEach(() => {
	for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixture() {
	const home = realpathSync(mkdtempSync(join(tmpdir(), "permission-paths-")));
	roots.push(home);
	vi.stubEnv("HOME", home);
	const parent = join(home, "project");
	const cwd = join(parent, "src");
	const agentDir = join(home, "agent");
	const project = join(cwd, CONFIG_DIR_NAME);
	for (const path of [agentDir, project, join(parent, ".git")]) mkdirSync(path, { recursive: true });
	const session = {};
	const messages: string[] = [];
	function checker(raw: unknown = {}, interactive = false) {
		const gate = createPermissionGate({
			agentDir,
			settings: { section: () => raw, path: join(agentDir, "engine.json"), layers: { paths: [], trusted: [] } },
			onSessionStart() {},
		} as unknown as HostServices);
		const context = {
			cwd,
			sessionManager: session,
			mode: interactive ? "interactive" : "print",
			hasUI: interactive,
			ui: {
				async confirm(_: string, message: string) {
					messages.push(message);
					return true;
				},
			},
		} as unknown as ExtensionContext;
		return (toolName: string, input: Record<string, unknown>) =>
			gate.check({ type: "tool_call", toolCallId: "check", toolName, input }, context);
	}
	return { home, parent, cwd, agentDir, project, session, messages, checker };
}

describe("mandatory instruction review", () => {
	it("011-3 counts the loader's context candidates, system files and automatic resource roots", async () => {
		const { home, parent, cwd, agentDir, project, checker } = fixture();
		const loader = readFileSync(new URL("../../src/core/resource-loader.ts", import.meta.url), "utf8");
		const packages = readFileSync(new URL("../../src/core/package-manager.ts", import.meta.url), "utf8");
		const list = loader.match(/function loadContextFileFromDir.*?const candidates = (\[[^\]]+\])/su);
		const candidates: string[] = JSON.parse(list![1]);
		const paths = [agentDir, cwd, parent, home].flatMap((dir) => candidates.map((file) => join(dir, file)));
		for (const [, base, name] of loader.matchAll(
			/join\((this\.agentDir|this\.cwd, CONFIG_DIR_NAME), "([^"]+\.md)"/gu,
		)) {
			paths.push(join(base === "this.agentDir" ? agentDir : project, name));
		}
		for (const [, base, name] of packages.matchAll(/join\((globalBaseDir|projectBaseDir), "([^"]+)"\)/gu)) {
			if (name !== "extensions" && name !== "themes") {
				paths.push(join(base === "globalBaseDir" ? agentDir : project, name, "example", "SKILL.md"));
			}
		}
		for (const [, base, dir, name] of packages.matchAll(/join\((getHomeDir\(\)|dir), "(\.agents)", "([^"]+)"/gu)) {
			for (const root of base === "dir" ? [cwd, parent] : [home])
				paths.push(join(root, dir, name, "example", "SKILL.md"));
		}
		expect(new Set(paths).size).toBe(31);
		const check = checker();
		for (const path of paths) {
			expect
				.soft((await check("write", { path, content: "note" }))?.reason, path)
				.toContain("instruction file (ask)");
		}
		for (const path of [join(parent, "SYSTEM.md"), join(cwd, "skills", "note.md"), join(cwd, "notes.md")]) {
			expect(await check("write", { path, content: "note" })).toBeUndefined();
		}
	});

	it("011-3 follows instruction links and keeps exact grants distinct from wildcard grants", async () => {
		const { parent, cwd, project, checker } = fixture();
		const path = join(cwd, "notes.md");
		symlinkSync(path, join(parent, "CLAUDE.md"));
		symlinkSync(join(cwd, "dest"), join(project, "prompts"), "dir");
		for (const target of [path, join(cwd, "dest", "note.md")]) {
			const grant = (match: string) => checker({ rules: [{ tool: "edit", match, action: "allow" }] });
			expect((await grant("*")("edit", { path: target }))?.reason).toContain("instruction file (ask)");
			expect(await grant(target)("edit", { path: target })).toBeUndefined();
		}
	});

	it("106-1 folds compatibility and ignorable characters on new destinations", async () => {
		const { agentDir, checker } = fixture();
		const check = checker();
		for (const name of ["AGENTſ.md", "S\u200cYSTEM.md", "ſettings.json", "modelſ.json"]) {
			expect.soft((await check("write", { path: join(agentDir, name), content: "" }))?.block, name).toBe(true);
		}
	});
});

describe("restrictive path rules", () => {
	it.each(["ask", "deny"])("011-4 matches aliases only for %s, never for allow", async (action) => {
		const { cwd, checker } = fixture();
		const match = join(cwd, ".Env");
		const check = checker({ rules: [{ tool: "write", match, action }] });
		const allow = checker({ default: "deny", rules: [{ tool: "write", match, action: "allow" }] });
		for (const path of [".ENV", ".env. ", ".env::$DATA", ".env/..namedfork/data", ".env/rsrc", ".e\u200cnv"]) {
			expect.soft((await check("write", { path }))?.reason, path).toContain(`(${action})`);
			expect((await allow("write", { path }))?.block).toBe(true);
		}
		expect(await allow("write", { path: match })).toBeUndefined();
	});

	it("114-2 filters canonical results and reports scope for folded prefixes", async () => {
		const { cwd, home, session, checker } = fixture();
		const link = join(home, "alias");
		symlinkSync(cwd, link, "dir");
		writeFileSync(join(cwd, "notes"), "");
		const check = checker({ rules: [{ tool: "read", match: join(cwd.toUpperCase(), "NOTE?"), action: "deny" }] });
		await check("ls", { path: link });
		const filter = searchExclusions("ls", link, session);
		expect.soft(filter.notices).toContain("Results were left out by permission rules");
		expect(filter.excludes("notes")).toBe(true);
	});

	it("102-1 returns no filesystem error or resolved path on a failed lookup", async () => {
		const { cwd, checker } = fixture();
		const path = join(cwd, "private");
		writeFileSync(path, "");
		expect((await checker()("read", { path: join(path, "child") }))?.reason).toBe(
			"Permission denied: cannot resolve read call; check path or arguments",
		);
	});

	it("118-1 and 127-2 follow missing credentials through forward-slash paths and dangling links", async () => {
		const { cwd, agentDir, checker } = fixture();
		const check = checker();
		symlinkSync(agentDir, join(cwd, "link"), "dir");
		symlinkSync(join(agentDir, "models.json"), join(cwd, "missing"));
		for (const path of [join(cwd, "link", "mcp-auth.json").replaceAll(sep, "/"), join(cwd, "missing")]) {
			expect((await check("write", { path }))?.reason).toContain("protected engine path");
		}
	});
});

describe("approval text", () => {
	it("112-1 distinguishes literal notation from control characters", async () => {
		const { checker, messages } = fixture();
		const check = checker({ default: "ask" }, true);
		await check("write", { path: "a\\u{a}", content: "\\u{9}\t" });
		expect(messages[0]).toContain("a\\\\u{a}");
		expect(messages[0]).toContain("\\\\u{9}\\u{9}");
	});

	it("113-1 does not claim unchanged settings for special keys on either side", async () => {
		const { agentDir, checker, messages } = fixture();
		const path = join(agentDir, "settings.json");
		const check = checker({}, true);
		for (const key of ["__proto__", "constructor", "prototype"]) {
			const content = JSON.stringify({ [key]: { extensions: ["example"] } });
			writeFileSync(path, "{}");
			await check("write", { path, content });
			writeFileSync(path, content);
			await check("write", { path, content: "{}" });
		}
		expect(messages).toHaveLength(6);
		for (const message of messages) expect(message).toContain("Cannot compare settings");
	});

	it("110-1 previews both replacements after the built-in edit preparation", async () => {
		const { cwd, checker, messages } = fixture();
		const check = checker({ default: "ask" }, true);
		const edit = createEditToolDefinition(cwd);
		const edits = [{ oldText: "first", newText: "one" }];
		for (const list of [edits, JSON.stringify(edits)]) {
			const input = edit.prepareArguments!({ path: "file", edits: list, oldText: "second", newText: "two" });
			expect(await check("edit", input as Record<string, unknown>)).toBeUndefined();
			expect(messages.at(-1)).toMatch(/New 1:\n\+ one[\s\S]*New 2:\n\+ two/u);
		}
	});
});

describe("built-in tools", () => {
	it("103-1 cannot replace a directory containing a protected file with a file write", async () => {
		const { agentDir, cwd } = fixture();
		const path = dirname(join(agentDir, "engine.json"));
		await expect(createWriteTool(cwd).execute("test", { path, content: "note" })).rejects.toThrow();
	});

	it("117-1 inventories built-in shell tools and 104-1 limits grants on empty forms", async () => {
		const { checker } = fixture();
		expect([...allToolNames].sort()).toEqual(["bash", "edit", "find", "grep", "ls", "powershell", "read", "write"]);
		const check = checker({ default: "deny", rules: [{ tool: "*", match: "**", action: "allow" }] });
		for (const tool of ["bash", "powershell"]) {
			for (const command of ["", "  ", ">/dev/null", "FOO=1"])
				expect((await check(tool, { command }))?.block).toBe(true);
		}
	});
});
