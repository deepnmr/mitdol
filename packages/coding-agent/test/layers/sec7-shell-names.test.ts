// Shell restrictions must not be evaded by hiding the command name, a wrapper option value or a redirection.
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ExtensionContext } from "../../src/core/extensions/types.ts";
import type { HostServices } from "../../src/layers/host-services.ts";
import { createPermissionGate } from "../../src/layers/permissions.ts";
import { hiddenCommandNames, restrictionTexts } from "../../src/layers/shell-simple.ts";

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** The real gate with the given permissions; with `confirm` it has a screen, else it runs as print mode. */
function gate(raw: unknown, confirm?: (title: string, message: string) => Promise<boolean>) {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), "shell-names-")));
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
		instance.check({ type: "tool_call", toolCallId: "names", input: { command }, toolName }, context);
}

const denyRm = { rules: [{ tool: "bash", match: "rm*", action: "deny" }] };

it("checks literal home-relative command paths by their last name without asking", async () => {
	const confirm = vi.fn(async () => false);
	const check = gate(denyRm, confirm);
	const braced = "$" + "{HOME}";
	for (const prefix of ["$HOME", braced, '"$HOME"', `"${braced}"`, "~"]) {
		expect(await check(`${prefix}/.bun/bin/bun test`)).toBeUndefined();
		expect(await check(`${prefix}/bin/rm file`)).toMatchObject({ block: true });
	}
	expect(await check('"$HOME/.local/bin/tool" test')).toBeUndefined();
	expect(confirm).not.toHaveBeenCalled();
});

it("still asks for a changed home, a different variable or a dynamic suffix", async () => {
	const confirm = vi.fn(async () => false);
	const check = gate(denyRm, confirm);
	for (const command of [
		"HOME=/tmp; $HOME/bin/tool",
		"export HOME=/tmp; ~/bin/tool",
		"$OTHER/bin/tool",
		"$HOME/bin/$tool",
		"$HOME/bin/t*",
	]) {
		confirm.mockClear();
		await check(command);
		expect(confirm).toHaveBeenCalledTimes(1);
	}
});

// The five forms of review comment 189-1: the shell builds the name at run time.
const hiddenNames = [
	"c=rm; $c marker",
	"r$@m -rf marker",
	"$'rm' -rf marker",
	"{rm,-rf,marker}",
	"/bin/r[m] -rf marker",
];

describe("hidden command names (189-1)", () => {
	it("finds the command word that holds an expansion, behind wrappers and inside -c and eval bodies", () => {
		for (const command of [
			...hiddenNames,
			`rm\${IFS}-rf\${IFS}marker`,
			"`echo rm` marker",
			'"$c" marker',
			'$"rm" marker',
			"\\rm marker",
			"r?m marker",
			"sudo $c marker",
			"env FOO=1 $c marker",
			"xargs $c",
			"sudo --user root $c",
			"echo ok | $c marker",
			"echo $($c marker)",
			'sh -c "$c marker"',
			"eval '$c marker'",
			"bash <<< '$c marker'",
			"find . -exec $c {} +",
			"3>f $c marker",
		]) {
			expect.soft(hiddenCommandNames("bash", command), command).not.toEqual([]);
		}
	});

	it("leaves argument positions, quoted names and shell keywords alone", () => {
		for (const command of [
			"echo $HOME",
			"FOO=1 npm test",
			"FOO=$(pwd) npm test",
			"ls src/*.ts",
			"git status 2>&1 | head",
			'"rm" x',
			"'$x' y",
			"[ -f x ] && echo y",
			"[[ $a == *.ts || $b == x ]] && echo y",
			"if (( $# > 0 )); then echo $1; fi",
			"echo $(( $x + 1 ))",
			"for f in *.ts; do echo $f; done",
			"case $f in *.ts) echo ts;; *.js) echo js;; esac",
			"{ echo a; echo b; } > out",
			`arr=($x y); echo \${arr[0]}`,
			"cat <<EOF > out\n$HOME stuff\n*.ts\nEOF",
			"cat <<'EOF'\n$x y\nEOF",
			"bash script.sh $x",
			"python $script",
			". ~/.profile",
			"xargs -I{} cp {} dest",
			'echo "today: $(date)"',
			"find . -name '*.ts' -exec grep -l x {} +",
			"time -p make",
			"nice -10 make -j8",
		]) {
			expect.soft(hiddenCommandNames("bash", command), command).toEqual([]);
		}
	});

	it("reads PowerShell call operators and Invoke-Expression, not script blocks", () => {
		for (const command of [
			"& $cmd x",
			". $profile",
			'& "$env:ProgramFiles\\x.exe"',
			"iex $text",
			"Invoke-Expression 'x'",
		]) {
			expect.soft(hiddenCommandNames("powershell", command), command).not.toEqual([]);
		}
		for (const command of [
			"Get-ChildItem | Where-Object { $_.Length -gt 1 }",
			"$x = Get-Item .; $x.Name",
			"& 'C:\\Program Files\\x.exe' a",
			".\\build.ps1",
			'Write-Host "$HOME"',
		]) {
			expect.soft(hiddenCommandNames("powershell", command), command).toEqual([]);
		}
	});

	it("refuses or asks every hidden form under a named shell restriction", async () => {
		const check = gate(denyRm);
		for (const command of [...hiddenNames, `rm\${IFS}-rf\${IFS}marker`]) {
			expect.soft((await check(command))?.block, command).toBe(true);
		}
		const result = await check("c=rm; $c marker");
		expect(result?.reason).toContain("could not be determined");
		expect(result?.reason).toContain("write the command name literally");
	});

	it("only a rule that names the shell tool switches the check on", async () => {
		const command = "c=echo; $c hi";
		for (const tool of ["bash", "ba*", "?ash"]) {
			expect((await gate({ rules: [{ tool, match: "rm*", action: "ask" }] })(command))?.block, tool).toBe(true);
		}
		for (const raw of [
			{},
			{ default: "allow" },
			{ rules: [{ tool: "*", match: "/secret/*", action: "deny" }] },
			{ rules: [{ tool: "*", match: "rm*", action: "deny" }] },
			{
				rules: [
					{ tool: "bash", action: "deny" },
					{ tool: "bash", match: "*", action: "allow" },
				],
			},
			{ rules: [{ tool: "powershell", match: "rm*", action: "deny" }] },
		]) {
			expect(await gate(raw)(command), JSON.stringify(raw)).toBeUndefined();
		}
		expect(
			(await gate({ rules: [{ tool: "powershell", match: "rm*", action: "deny" }] })("& $c", "powershell"))?.block,
		).toBe(true);
	});

	it("keeps a matching deny a deny, and asks once per call with a screen", async () => {
		const confirm = vi.fn(async () => true);
		const check = gate(denyRm, confirm);
		expect((await check(`rm\${IFS}marker`))?.reason).toContain("rule [0] (deny)");
		expect(confirm).not.toHaveBeenCalled();
		expect(await check("c=echo; $c hi")).toBeUndefined();
		expect(await check("c=echo; $c hi")).toBeUndefined();
		expect(confirm).toHaveBeenCalledTimes(2);
	});
});

describe("wrapper options (189-2)", () => {
	it("skips values of known options in every spelling", () => {
		for (const command of [
			"sudo --user root rm marker",
			"sudo --user=root rm marker",
			"sudo -nu root rm marker",
			"sudo -Eu root rm marker",
			"sudo -uroot rm marker",
			"sudo -u root -- rm marker",
			"timeout --signal KILL 5 rm marker",
			"timeout --kill-after 3 -s KILL 5 rm marker",
			"env --unset A rm marker",
			"env --chdir /tmp rm marker",
			"nice --adjustment 5 rm marker",
			"xargs --max-args 1 rm marker",
			"doas -u root rm marker",
		]) {
			expect.soft(restrictionTexts(command), command).toContain("rm marker");
		}
	});

	it("adds both readings after an unknown option and stops at the first command word", () => {
		const texts = restrictionTexts("sudo --frobnicate value rm marker");
		expect(texts).toContain("value rm marker");
		expect(texts).toContain("rm marker");
		const single = restrictionTexts("sudo --frobnicate rm marker");
		expect(single).toContain("rm marker");
	});

	it("does not take an argument of the wrapped command for a command", async () => {
		const check = gate(denyRm);
		for (const command of [
			"xargs grep rm foo",
			"find . -name rm -print",
			"sudo echo rm x",
			"env FOO=rm ls",
			"sudo -n grep rm x",
			"timeout 5 grep rm file",
			"nice -n 5 grep rm file",
		]) {
			expect.soft(await check(command), command).toBeUndefined();
		}
	});
});

describe("leading redirections (189-3)", () => {
	it("finds the command behind any redirection", async () => {
		const check = gate(denyRm);
		for (const command of [
			"3>f rm x",
			">out 2>&1 rm x",
			"<in rm x",
			"2>>log rm x",
			"< /etc/hostname rm -rf x",
			"> f rm x",
		]) {
			expect.soft(restrictionTexts(command), command).toContain(command.slice(command.indexOf("rm")));
			expect.soft((await check(command))?.block, command).toBe(true);
		}
		expect(await check("echo rm > f")).toBeUndefined();
	});
});

describe("indirect bodies (189-4)", () => {
	it("reads the -c string of a shell, eval arguments and a literal here-string or here-document", async () => {
		const check = gate(denyRm);
		for (const command of [
			'sh -c "rm marker"',
			'sh -c "rm -rf /tmp/x"',
			"bash -lc 'rm marker'",
			"sh -ec 'echo a; rm marker'",
			"zsh -c 'rm marker'",
			'env X=1 bash -lc "rm marker"',
			'sudo -u root sh -c "rm marker"',
			"eval 'rm marker'",
			"eval 'rm -rf /tmp/x'",
			'bash <<< "rm x"',
			"bash<<<'rm x'",
			"sh <<EOF\nrm marker\nEOF",
		]) {
			expect.soft((await check(command))?.block, command).toBe(true);
		}
	});

	it("does not read quoted text of other commands as a command", async () => {
		const check = gate(denyRm);
		for (const command of [
			'git commit -m "rm old file"',
			'echo "rm -rf x"',
			"grep 'rm -rf' file",
			"printf '%s' 'rm x'",
		]) {
			expect.soft(await check(command), command).toBeUndefined();
		}
	});
});

describe("unchanged normal commands under a named restriction", () => {
	it("runs them without a question", async () => {
		const confirm = vi.fn(async () => false);
		const check = gate(denyRm, confirm);
		for (const command of [
			"echo $HOME",
			"FOO=1 npm test",
			"ls src/*.ts",
			"git status 2>&1 | head",
			"xargs grep rm foo",
			"find . -name rm -print",
			"sudo echo rm x",
			'git commit -m "rm old file"',
			'echo "rm -rf x"',
		]) {
			expect.soft(await check(command), command).toBeUndefined();
		}
		expect(confirm).not.toHaveBeenCalled();
	});
});
