// Shell restrictions follow the command through syntax the scanner read differently from the shell (review round 8).
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ExtensionContext } from "../../src/core/extensions/types.ts";
import type { HostServices } from "../../src/layers/host-services.ts";
import { createPermissionGate } from "../../src/layers/permissions.ts";
import { hiddenCommandNames } from "../../src/layers/shell-simple.ts";

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** The real gate with the given permissions; with `confirm` it has a screen, else it runs as print mode. */
function gate(raw: unknown, confirm?: (title: string, message: string) => Promise<boolean>) {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), "shell-r8-")));
	dirs.push(dir);
	// Only the settings, startup hook and agent directory are used by the gate.
	const instance = createPermissionGate({
		agentDir: dir,
		settings: { section: () => raw, path: join(dir, "engine.json"), layers: { paths: [], trusted: [] } },
		onSessionStart() {},
	} as unknown as HostServices);
	const context = {
		cwd: dir,
		mode: confirm ? "tui" : "print",
		hasUI: !!confirm,
		ui: { confirm },
		sessionManager: {},
	} as unknown as ExtensionContext;
	return (command: string, toolName = "bash") =>
		instance.check({ type: "tool_call", toolCallId: "r8", input: { command }, toolName }, context);
}

const denyRm = { rules: [{ tool: "bash", match: "rm*", action: "deny" }] };
const DENY = "rule [0] (deny)";
const ASK = "an unknown command name (ask)";

/** Each command must be refused by the deny rule itself, not only asked about. */
async function expectDenied(commands: string[]) {
	const check = gate(denyRm);
	for (const command of commands) expect.soft((await check(command))?.reason, command).toContain(DENY);
}

/** Each command must at least ask (refused without a screen) under a named shell restriction. */
async function expectAsked(commands: string[]) {
	const check = gate(denyRm);
	for (const command of commands) expect.soft((await check(command))?.block, command).toBe(true);
}

/** Each command must run as before under a named shell restriction, without a question. */
async function expectUnchanged(commands: string[]) {
	const confirm = vi.fn(async () => false);
	const check = gate(denyRm, confirm);
	for (const command of commands) expect.soft(await check(command), command).toBeUndefined();
	expect(confirm).not.toHaveBeenCalled();
}

/** A command named by an expansion behind the construct must be found; only the lexer can find it, the raw parts cannot. */
function expectHidden(commands: string[]) {
	for (const command of commands)
		expect.soft(hiddenCommandNames("bash", command), JSON.stringify(command)).not.toEqual([]);
}

describe("wrapper and command words (137, 138, 135)", () => {
	it("137-1 reads a -c script that starts with an assignment", async () => {
		await expectDenied(["bash -c 'X=1 rm marker'", 'sh -c "X=1 rm marker"', "bash -c X=1\\;rm\\ marker"]);
		await expectAsked(["bash -c 'X=1 $c marker'"]);
		await expectUnchanged(["X=1 echo hi", "FOO=1 npm test", "bash -c 'X=1 echo hi'"]);
	});

	it("137-2 finds quoted or escaped -exec and asks for expansions that may become one", async () => {
		await expectDenied([
			"find . '-exec' rm marker {} +",
			"find . -ex\\ec rm marker {} +",
			'find . "-exec" rm marker \\;',
			'find . "$opt" rm marker',
		]);
		await expectAsked(["find . $opt marker", "find . {-exec,marker} +"]);
		await expectUnchanged([
			"find . -name '*.ts' -exec grep -l x {} +",
			"find . -type f -exec wc -l {} \\;",
			'find "$dir/src" -name x',
			'find "$dir" -name "$pattern" -print',
			"find $HOME/src -name x",
			"find . -name *.ts",
		]);
	});

	it("137-3 skips a redirection between an option and its value", async () => {
		await expectDenied(["sudo -u >/dev/null root rm marker", "timeout -s 2>log KILL 5 rm marker"]);
	});

	it("137-4 reads a trap action behind a redirection or a quoted --", async () => {
		await expectDenied(["trap 2>/dev/null 'rm marker' EXIT", "trap \"--\" 'rm marker' EXIT"]);
		await expectUnchanged(["trap 'echo done' EXIT", "trap - EXIT"]);
	});

	it("137-5 reads every fish -c and -C body", async () => {
		await expectDenied([
			"fish -c true -c 'rm marker'",
			"fish -c true -C 'rm marker'",
			"fish --command=true --command='rm marker'",
		]);
		await expectUnchanged(["fish -c 'echo hi' arg"]);
	});

	it("137-6 asks for an unquoted expansion in a shell's option position", async () => {
		await expectAsked(["bash $X/a", 'bash ""$X', 'bash "$X"$Y/a']);
		await expectUnchanged([
			"bash script.sh",
			'bash "$dir/run.sh"',
			"bash $HOME/run.sh",
			"bash ~/run.sh",
			'bash -- "$script"',
		]);
	});

	it("138-1 keeps reading a shell option bundle after a value letter", async () => {
		await expectDenied(["bash -oc posix 'rm marker'", "bash -co posix 'rm marker'", "bash -Oc extglob 'rm marker'"]);
	});

	it("138-2 does not take an unknown attached long option for a known one", async () => {
		await expectDenied(["env --split-string='rm marker'", "sudo --bogus=1 rm marker", "env --split='rm marker'"]);
		expectHidden(["env --bogus='$c marker' ls", "sudo --bogus=$c ls"]);
		await expectUnchanged(["sudo --user=root ls", "env --chdir=/tmp ls", "sudo --us=root ls"]);
	});

	it("138-3 reads every tar option that runs a command", async () => {
		await expectDenied([
			"tar -cf x.tar --checkpoint-action=exec='rm marker' .",
			"tar --to-command 'rm marker' -xf x.tar",
			"tar --to-command='rm marker' -xf x.tar",
			"tar --use-compress-program='rm marker' -cf x .",
			"tar -I 'rm marker' -cf x .",
			"tar -F 'rm marker' -cf x .",
			"tar --to-comm='rm marker' -xf x",
			"tar --info-script 'rm marker' -cf x .",
			"tar --new-volume-script='rm marker' -cf x .",
			"tar --rsh-command='rm marker' -cf host:x .",
		]);
		await expectDenied(["tar cfI x.tar 'rm marker' .", "tar -cIrm\\ marker x"]);
		await expectAsked(["tar -cqI marker .", "tar cqI marker", "tar --to-command=$c -xf x"]);
		await expectUnchanged([
			"tar -czf out.tar.gz src",
			"tar -xzvf a.tar.gz",
			"tar --exclude=node_modules -cf x .",
			"tar --checkpoint=10 -cf x .",
			"tar xzf a.tar.gz",
		]);
	});

	it("135-1 does not take the command after xargs --replace, --eof or --max-lines for their value", async () => {
		await expectDenied(["xargs --replace rm marker", "xargs --eof rm marker", "xargs --max-lines rm marker"]);
		await expectUnchanged(["xargs grep rm foo", "xargs --replace=X echo X"]);
	});
});

describe("home directory (136)", () => {
	it("136-1 asks for a home-relative command when the input may write HOME", async () => {
		await expectAsked([
			"for HOME in /x; do ~/bin/tool; done",
			"printf -vHOME /x; ~/bin/tool",
			"HOME[0]=/x; ~/bin/tool",
			'export HO""ME=/x; ~/bin/tool',
			"declare HOME=/x; $HOME/bin/tool",
			`n=HO; read "\${n}ME" < f; ~/bin/tool`,
			`: \${HOME:=/x}; ~/bin/tool`,
		]);
		await expectUnchanged([
			"~/.bun/bin/bun test",
			"$HOME/bin/tool x",
			'"$HOME/.local/bin/tool" test',
			`\${HOME}/bin/tool x`,
			"echo $HOMEBREW_PREFIX; ~/bin/tool",
		]);
	});
});

describe("lexer (139, 140)", () => {
	it("139-1 starts a new command right after ]]", async () => {
		await expectDenied(["[[ a == a ]]&&rm marker", "[[ a == a ]]\nrm marker", "[[ a == a ]]||rm marker"]);
		expectHidden(["[[ a == a ]]&&$c marker", "[[ a == a ]]\n$c marker", "[[ a ]]|$c"]);
		await expectUnchanged(["[[ $a == *.ts || $b == x ]] && echo y"]);
	});

	it("139-2 does not open a test for [[ used as a case pattern", async () => {
		await expectDenied(["case x in x | [[ ) rm marker;; esac", "case x in [[) true && rm marker;; esac"]);
		expectHidden(["case x in x | [[ ) $c marker;; esac", "case x in [[) true && $c marker;; esac"]);
	});

	it("139-3 closes a case only at esac in the first place of a pattern list", async () => {
		await expectAsked(['echo "$(case esac in (esac) rm marker;; esac)"', "case x in a|esac) rm marker;; esac"]);
		expectHidden(['echo "$(case esac in (esac) $c marker;; esac)"', "case x in a|esac) echo;; esac; $c"]);
		await expectUnchanged(["case $f in *.ts) echo ts;; esac", "case $f in (*.ts) echo ts;; esac"]);
	});

	it(`140-1 reads single quotes inside an unquoted \${...}`, async () => {
		await expectDenied([`echo \${x:-'}'}; rm marker #'`]);
		await expectAsked([`echo "\${x:-'}'}"; rm marker #'`]);
		expectHidden([`echo \${x:-'}'}; $c marker #'`, `echo "\${x:-'}'}"; echo #'`]);
		await expectUnchanged([`echo \${x:-'a b'}`, `echo "\${x:-default}"`]);
	});

	it("140-2 skips single quotes when finding the end of (( ))", async () => {
		await expectAsked(["echo $((echo '))'; rm marker) ) #'"]);
		expectHidden(["echo $((echo '))'; $c marker) ) #'", "((echo '))'; $c marker) ) #'"]);
		await expectUnchanged(["echo $(( x + 1 ))", "(( n > 0 )) && echo y"]);
	});

	it('140-3 unescapes \\" in backticks inside double quotes', async () => {
		await expectDenied(['echo "`echo \\"\'\\"; rm marker #\'`"']);
		expectHidden(['echo "`echo \\"\'\\"; $c marker #\'`"']);
		await expectUnchanged(['echo "`date`"']);
	});

	it("140-4 computes the here-document delimiter as the shell does", async () => {
		await expectAsked(["cat <<$'EOF'\nx\nEOF\nrm marker\n$EOF"]);
		await expectDenied(['cat <<"E\\OF"\nE\\OF\nrm marker\nEOF']);
		expectHidden(['cat <<"E\\OF"\nE\\OF\n$c marker\nEOF']);
		// Body lines are still compared with deny rules as raw text (the stricter side); they are not command names.
		for (const command of ["cat <<'EOF'\n$c marker\nEOF", 'cat <<"EOF"\n$c marker\nEOF', "cat <<E'O'F\n$c\nEOF"])
			expect.soft(hiddenCommandNames("bash", command), JSON.stringify(command)).toEqual([]);
	});

	it(`140-5 reads \${ cmd; } as a command substitution`, async () => {
		await expectAsked([`echo \${ rm marker; }`, `echo \${| rm marker; }`]);
		expectHidden([`echo \${ $c marker; }`, `echo \${| echo; }`]);
		await expectUnchanged([`echo \${x}`, `echo \${#x}`]);
	});
});

describe("quote decoding (141)", () => {
	it("141-1 drops a line continuation inside double quotes", async () => {
		await expectDenied(['"r\\\nm" marker', 'bash -c "r\\\nm marker"', 'eval "r\\\nm marker"']);
	});

	it("141-2 decodes ANSI-C quotes as bash does", async () => {
		await expectDenied(["$'\\U00000072m' marker", "$'\\562m' marker", "$'rm\\0x' marker", "$'r\\x6d' marker"]);
	});
});

describe("PowerShell (141)", () => {
	const denyPs = { rules: [{ tool: "powershell", match: "Remove-*", action: "deny" }] };

	it("141-3 finds Invoke-Expression and call operators in equivalent spellings", async () => {
		const check = gate(denyPs);
		for (const command of [
			"i`ex $x",
			".$x",
			"$r=iex $x",
			"$r=&$x",
			"Microsoft.PowerShell.Utility\\Invoke-Expression $x",
			'Write-Host "$(iex $x)"',
		]) {
			expect.soft(hiddenCommandNames("powershell", command), command).not.toEqual([]);
			expect.soft((await check(command, "powershell"))?.block, command).toBe(true);
		}
	});

	it("141-4 skips comments and here-strings before matching quotes, and asks when quoting is unbalanced", () => {
		for (const command of ["# it's\niex $x #'", "<# it's #> iex $x", "@'\nit's\n'@\niex $x", "Write-Host 'open"]) {
			expect.soft(hiddenCommandNames("powershell", command), JSON.stringify(command)).not.toEqual([]);
		}
		for (const command of [
			"Get-ChildItem | Where-Object { $_.Length -gt 1 } # it's fine",
			"$x = Get-Item .; $x.Name",
			"& 'C:\\Program Files\\x.exe' a",
			".\\build.ps1",
			'Write-Host "$HOME"',
			'Write-Host "it\'s $(Get-Date)"',
			"@'\nplain text\n'@ | Out-File x",
		]) {
			expect.soft(hiddenCommandNames("powershell", command), JSON.stringify(command)).toEqual([]);
		}
	});
});

describe("unchanged without a named shell restriction", () => {
	it("runs the newly asked forms when no rule names the shell tool", async () => {
		const forms = [
			"bash $X/a",
			"find . $opt marker",
			"tar -cqI marker .",
			`echo \${ echo hi; }`,
			"for HOME in /x; do ~/bin/tool; done",
		];
		for (const raw of [{}, { default: "allow" }, { rules: [{ tool: "*", match: "rm*", action: "deny" }] }]) {
			const check = gate(raw);
			for (const command of forms) expect.soft(await check(command), command).toBeUndefined();
		}
	});

	it("asks once per call with a screen and never turns a deny into a question", async () => {
		const confirm = vi.fn(async () => true);
		const check = gate(denyRm, confirm);
		expect(await check("find . $opt marker")).toBeUndefined();
		expect(confirm).toHaveBeenCalledTimes(1);
		expect((await check("tar -I 'rm marker' -cf x ."))?.reason).toContain(DENY);
		expect(confirm).toHaveBeenCalledTimes(1);
		const refused = await gate(denyRm)("bash $X/a");
		expect(refused?.reason).toContain(ASK);
	});
});
