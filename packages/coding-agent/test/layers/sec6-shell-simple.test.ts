// Gate regressions: a patterned allow must prove the whole command is simple.
import {
	existsSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	rmSync,
	statSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { ExtensionContext } from "../../src/core/extensions/types.ts";
import type { HostServices } from "../../src/layers/host-services.ts";
import { createPermissionGate, parsePermissionRules } from "../../src/layers/permissions.ts";
import { searchExclusions } from "../../src/layers/search-exclusions.ts";
import { simpleCommands } from "../../src/layers/shell-simple.ts";

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function fixture(raw: unknown, confirm?: (title: string, message: string) => Promise<boolean>) {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), "shell-policy-")));
	dirs.push(dir);
	// Only the settings, startup hook and agent directory are used by the gate.
	const gate = createPermissionGate({
		agentDir: dir,
		settings: { section: () => raw, path: join(dir, "engine.json"), layers: { paths: [], trusted: [] } },
		onSessionStart() {},
	} as unknown as HostServices);
	const session = {};
	const context = {
		cwd: dir,
		mode: confirm ? "interactive" : "print",
		hasUI: !!confirm,
		ui: { confirm },
		sessionManager: session,
	} as unknown as ExtensionContext;
	const check = (toolName: string, input: Record<string, unknown>) =>
		gate.check({ type: "tool_call", toolCallId: "test", input, toolName }, context);
	return { dir, session, check, shell: (command: string, tool = "bash") => check(tool, { command }) };
}

describe("simple command grammar", () => {
	it("keeps argument boundaries, quoted data and empty arguments", () => {
		expect(
			simpleCommands(
				`git\tstatus 2>& 1 | head -n 5 && echo 'it''s' a" b" '' ';$#' || ls src/*.ts;\ngrep -rn "a b" src`,
			),
		).toEqual([
			["git", "status"],
			["head", "-n", "5"],
			["echo", "its", "a b", "", ";$#"],
			["ls", "src/*.ts"],
			["grep", "-rn", "a b", "src"],
		]);
		for (const redirect of ["2>&1", ">/dev/null", "2>/dev/null", "&>/dev/null", ">&/dev/null", "</dev/null"]) {
			for (const gap of ["", " "]) {
				const suffix = redirect.replace(/(1|\/dev\/null)$/u, `${gap}$1`);
				expect(simpleCommands(`git status ${suffix}`), suffix).toEqual([["git", "status"]]);
			}
		}
	});
	it("rejects incomplete commands, execution syntax and ambiguous words", () => {
		for (const text of [
			"",
			" ",
			">/dev/null",
			"| git",
			"git &&",
			"git || | ls",
			"git ;; ls",
			"git # hi",
			"git & ls",
			"git |& ls",
			"git \\x",
			"git $HOME",
			"git `ls`",
			'git "\\x"',
			'git "$x"',
			'git "`x`"',
			"git 'x",
			"git !",
			"git (x)",
			"git {x}",
			"git >x",
			"git </dev/nullx",
			"git 3>/dev/null",
			"git 2>&10",
			"git\rstatus",
			"git\x00x",
			"git\u200bx",
			"X=y git",
			"g*t",
			"g?t",
			"~git",
			"./git",
			"gît",
			"'git status'",
			"if",
			"then",
			"else",
			"elif",
			"fi",
			"for",
			"while",
			"until",
			"do",
			"done",
			"case",
			"esac",
			"select",
			"function",
			"time",
			"coproc",
			"[[",
		]) {
			expect(simpleCommands(text), text).toBeUndefined();
		}
	});
});

describe("shell allowance scope", () => {
	it.each([
		["R234-1", "echo `echo \\`other\\``", "echo *"],
		["R234-2 comment", 'echo "$(echo hi # )\nother\n)"', "echo *"],
		["R234-2 case", 'echo "$(case x in x) other;; esac)"', "echo *"],
		["R234-2 heredoc", 'echo "$(cat <<EOF\n)\nEOF\nother\n)"', "echo *"],
		["R234-3", "echo `echo \\\\'`; other; echo `echo \\'`", "echo *"],
		["R234-4", "echo $'\\'' ; other ; echo \\'", "echo *"],
		["R235-1", "VAR=x git status", "git *"],
		["R235-2", "X=`other` ls", "ls*"],
		["R235-3", "./nohup ls", "ls*"],
		["R235-4", "nohup env X=1 cmd", "env *"],
		["R235-5", "sudo git status", "git *"],
		["R236-1", "fish -c other", "fish *"],
		["R236-2", "BASH.exe -lc other", "BASH*"],
	])("%s cannot borrow the visible command's allowance", async (_, text, match) => {
		for (const action of ["ask", "deny"]) {
			const { shell } = fixture({ default: action, rules: [{ tool: "bash", match, action: "allow" }] });
			expect((await shell(text))?.block, text).toBe(true);
		}
	});
	it("checks each part separately, including restrictions on original spelling", async () => {
		const { shell } = fixture({
			default: "deny",
			rules: [
				{ tool: "bash", match: "git status", action: "allow" },
				{ tool: "bash", match: "head *", action: "allow" },
				{ tool: "bash", match: "* | head -n 9", action: "deny" },
			],
		});
		expect(await shell("git status 2>&1 | head -n 5")).toBeUndefined();
		expect((await shell("git status 2>&1 | head -n 9"))?.block).toBe(true);
		expect((await shell("git status; other"))?.block).toBe(true);
	});
	it("retains tool-wide grants and unrelated permissive defaults", async () => {
		for (const allow of [
			undefined,
			{ tool: "bash", action: "allow" },
			{ tool: "bash", match: "*", action: "allow" },
		]) {
			const rules = [
				{ tool: "bash", match: "other*", action: "deny" },
				{ tool: "bash", match: "review*", action: "ask" },
			];
			const { shell } = fixture({ default: allow ? "deny" : "allow", rules: allow ? [...rules, allow] : rules });
			for (const command of ["echo $HOME", "FOO=1 npm test", "echo hi\necho $HOME", "eval safe"])
				expect(await shell(command), command).toBeUndefined();
			for (const command of [
				"echo $HOME; other",
				"FOO=1 review x",
				"echo $(other)",
				"sudo other",
				"bash -lc 'other x'",
				"Env.exe other",
				"nohup env X=1 other",
				"X='a b' eval other",
				"xargs other",
				"fish -c other",
				"timeout 2 other",
				"ssh host other",
				"flock file other",
				"chroot root other",
				"python -c 'other x'",
				"tar --to-command=other",
				"sudo /bin/other",
				"other 2>&1",
				"VAR=1 other >/dev/null",
			])
				expect((await shell(command))?.block, command).toBe(true);
		}
	});
	it("applies exact restrictions behind wrappers with null redirects", async () => {
		const { shell } = fixture({ rules: [{ tool: "bash", match: "other x", action: "deny" }] });
		for (const command of ["sudo other x 2>&1", "X=y other x >/dev/null", "other x 2>/dev/null; echo $HOME"]) {
			expect((await shell(command))?.block, command).toBe(true);
		}
	});
	it("recognises indirect execution even with a broad pattern", async () => {
		const { shell } = fixture({ default: "ask", rules: [{ tool: "bash", match: "?*", action: "allow" }] });
		for (const text of [
			"ksh -c other",
			"fish -c other",
			"ash -c other",
			"python -c other",
			"perl -e other",
			"node -e other",
			"awk 'BEGIN{print 1}'",
			"nohup other",
			"watch other",
			"parallel other",
			"ssh host other",
			"flock file other",
			"chroot root other",
			"tar --to-command=other",
			"Env.cmd other",
			"powershell.exe -Command other",
			"FIND . -delete",
		]) {
			expect((await shell(text))?.block, text).toBe(true);
		}
	});
	it("limits PowerShell matches to one plain command", async () => {
		const { shell } = fixture({
			default: "ask",
			rules: [{ tool: "powershell", match: "Get-Item *", action: "allow" }],
		});
		expect(await shell("Get-Item ./foo_bar.txt", "powershell")).toBeUndefined();
		for (const text of ['Get-Item "file"', "Get-Item $HOME", "Get-Item a; Get-Item b"])
			expect((await shell(text, "powershell"))?.block).toBe(true);
	});
});

describe("review boundaries", () => {
	it.each(["grep", "find", "ls"] as const)("R087-1 read allow does not grant %s or its results", async (tool) => {
		const { dir, session, check } = fixture({
			rules: [
				{ tool: "read", action: "allow", match: "*" },
				{ tool, action: "deny" },
			],
		});
		writeFileSync(join(dir, "note"), "text");
		expect((await check(tool, { path: dir }))?.block).toBe(true);
		expect(searchExclusions(tool, dir, session).excludes("note")).toBe(true);
	});
	it("R227-1 refuses fork names, including through symbolic links", async () => {
		const { dir, check } = fixture({});
		for (const file of ["settings.json", "AGENTS.md", "engine.json"]) {
			for (const suffix of ["..namedfork/data", "..namedfork/rsrc", "rsrc"]) {
				const path = join(dir, file, suffix);
				const alias = join(dir, `${file}-${suffix.replace("/", "-")}`);
				symlinkSync(path, alias);
				for (const name of [path, alias])
					expect((await check("write", { path: name, content: "x" }))?.block, name).toBe(true);
			}
		}
	});
	it("R231-1 escapes controls in the private copy during review", async () => {
		let file = "";
		const { check } = fixture({ default: "ask" }, async (_, message) => {
			file = message.match(/^Full text: (.+)$/mu)?.[1] ?? "";
			expect(statSync(file).mode & 0o777).toBe(0o600);
			expect(readFileSync(file, "utf8")).toBe(`${"line\n".repeat(100)}\\u{1b}\\u{d}\\u{202e}`);
			return false;
		});
		await check("write", { path: "notes", content: `${"line\n".repeat(100)}\x1b\r\u202e` });
		expect(file).not.toBe("");
		expect(existsSync(file)).toBe(false);
	});

	it("R230-1 prefixes each line of the edit body", async () => {
		const { check } = fixture({ default: "ask" }, async (_, message) => {
			expect(message).toContain("Old 1:\n- before\nNew 1:\n+ after\n+ Old 2:\n+ content");
			return false;
		});
		expect(
			(await check("edit", { path: "notes", oldText: "before", newText: "after\nOld 2:\ncontent" }))?.block,
		).toBe(true);
	});
	it("R231-2 reports the actual gap for a single clipped line", async () => {
		const { check } = fixture({ default: "ask" }, async (_, message) => {
			expect(message).toContain("3800 UTF-8 bytes left out");
			return false;
		});
		await check("write", { path: "notes", content: "x".repeat(9000) });
	});
	it("R232-1 does not summarize oversized or non-file settings", async () => {
		const { dir, check } = fixture({}, async (_, message) => {
			expect(message).toContain("Cannot compare settings");
			return false;
		});
		const path = join(dir, "settings.json");
		writeFileSync(path, `{}${" ".repeat(1024 * 1024)}`);
		await check("write", { path, content: "{}" });
		rmSync(path);
		symlinkSync(dir, path);
		await check("write", { path, content: "{}" });
	});
	it("R086-2 flags unknown fields and empty matchers", () => {
		for (const extra of [{ pattern: "git *" }, { match: "" }, { tool: "" }]) {
			const parsed = parsePermissionRules({ rules: [{ tool: "bash", action: "allow", ...extra }] });
			expect(parsed.problems).toHaveLength(1);
			expect(parsed.rules).toEqual([{ index: -1, tool: "*", action: "ask" }]);
		}
	});
	it("R088-3 rejects invisible formatting in tool names", async () => {
		expect((await fixture({}).check("custom\u202e", {}))?.block).toBe(true);
	});
});

describe("file tools without a path", () => {
	it("refuses read, write and edit calls that name no path, and keeps the folder default for listing tools", async () => {
		// A tool registered under a built-in name may take its path under another key: with no `path` the rules
		// would be judged against the working folder only, so such a call is refused instead.
		const { check, dir } = fixture({
			default: "deny",
			rules: [{ tool: "*", match: `${realpathSync(tmpdir())}*`, action: "allow" }],
		});
		for (const tool of ["read", "write", "edit"]) {
			const result = await check(tool, { file_path: "/etc/hosts" });
			expect(result?.block, tool).toBe(true);
			expect(result?.reason, tool).toContain("path");
		}
		for (const tool of ["ls", "grep", "find"])
			expect(await check(tool, tool === "grep" ? { pattern: "x" } : {}), tool).toBeUndefined();
		expect(await check("read", { path: join(dir, "a.txt") })).toBeUndefined();
	});
});
