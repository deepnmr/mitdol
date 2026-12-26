// Decisions on shell text whose command sits in a nested region or behind a wrapper form. No command is ever run.
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { ExtensionContext } from "../../src/core/extensions/types.ts";
import type { HostServices } from "../../src/layers/host-services.ts";
import { createPermissionGate } from "../../src/layers/permissions.ts";

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

type Decision = "allow" | "ask" | "deny";

/** The real gate; the decision with a screen, checked against the one without a screen. */
function gate(rules: unknown[]) {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), "shell-regions-")));
	dirs.push(dir);
	const instance = createPermissionGate({
		agentDir: dir,
		settings: { section: () => ({ rules }), path: join(dir, "engine.json"), layers: { paths: [], trusted: [] } },
		onSessionStart() {},
	} as unknown as HostServices);
	return async (command: string): Promise<Decision> => {
		let asked = false;
		const ui = {
			async confirm() {
				asked = true;
				return false;
			},
		};
		const check = (hasUI: boolean) =>
			instance.check({ type: "tool_call", toolCallId: "regions", toolName: "bash", input: { command } }, {
				cwd: dir,
				mode: hasUI ? "tui" : "print",
				hasUI,
				ui,
				sessionManager: {},
			} as unknown as ExtensionContext);
		const shown = await check(true);
		const decision = shown === undefined ? "allow" : asked ? "ask" : "deny";
		expect((await check(false))?.block ?? false, `${command} without a screen`).toBe(decision !== "allow");
		return decision;
	};
}

const restricted = [
	{ tool: "bash", match: "rm *", action: "deny" },
	{ tool: "bash", match: "git push*", action: "ask" },
];

const denied = [
	["w06", "sudo -- sh -c 'rm -rf x'"],
	["w09", "env -S 'rm -rf x'"],
	["w10", "env --split-string='rm -rf x'"],
	["w17", "timeout --fore 5 rm -rf x"],
	["w25", "xargs --max-args=1 rm"],
	["e12", "bash +o posix -c 'rm -rf marker'"],
	["e13", "bash +x -c 'rm -rf marker'"],
	["e17", "trap 'rm -rf marker' EXIT"],
	["e18", "fish --command='rm -rf marker'"],
	["h05", "bash /dev/stdin <<< 'rm -rf marker'"],
	["h07", "bash -s -- a <<< 'rm -rf marker'"],
	["h12", "source /dev/stdin <<< 'rm -rf marker'"],
	["env attached", "env -iS'rm -rf x'"],
	["env options in the string", "env -S '-i A=1 rm' x"],
	["wrapper after --", "sudo -- env -i sh -c 'rm -rf x'"],
	["unknown option before an operand", "timeout --new-option 5 rm -rf x"],
	["xargs behind sudo", "xargs sudo rm"],
	["fish init command", "fish -C 'rm -rf x'"],
	["other name of standard input", ". /dev/fd/0 <<EOF\nrm -rf x\nEOF"],
];

const testDenied = [
	["after a test", 'if [[ -n "$a" && "$b" != c ]] && rm -rf x; then echo a; fi'],
	["substitution in a test", 'while [[ ( -n "$a" ) || $(rm x) ]]; do echo a; done'],
];

const asked = [
	["n01", `echo \${x:-$(r$@m -rf marker)}`],
	["n02", `: \${x:=$(r$@m -rf marker)}`],
	["n03", `echo "\${x:-$(r$@m -rf marker)}"`],
	["n04", `echo \${x:-\`r$@m -rf marker\`}`],
	["n05", "echo $(( $(r$@m -rf marker) + 1 ))"],
	["n06", "(( $(r$@m -rf marker) ))"],
	["n07", "arr=( $(r$@m -rf marker) )"],
	["n08", "((r$@m -rf marker); echo)"],
	["n09", "echo $((r$@m -rf marker); echo)"],
	["b06", "c=rm\n# note \\\n$c -rf marker"],
	["b07", "echo a # note \\\nr$@m -rf marker"],
	["p07", "( case a in a) :;; esac; r$@m -rf marker )"],
	["p08", "f() ( case a in a) :;; esac; r$@m -rf marker ); f"],
	["p09", "function f { r$@m -rf marker; }; f"],
	["h03", "cat <<EOF\n$(r$@m -rf marker)\nEOF"],
	["h04", "cat <<EOF\n`r$@m -rf marker`\nEOF"],
	["h06", "bash /dev/stdin <<EOF\nr$@m -rf marker\nEOF"],
	["h08", "cat <<'EOF'\nx \\\nEOF\nr$@m -rf marker"],
	["h09", "echo $[1<<2]\nr$@m -rf marker"],
	["h11", "echo $(cat <<EOF\n)\nEOF\nr$@m -rf marker)"],
	["e14", "bash $'-c' 'rm -rf marker'"],
	["e15", "c=-c; bash $c 'rm -rf marker'"],
	["e16", "bash {-c,'rm -rf marker'}"],
	["subscript", "a[1<<2]=5\nr$@m -rf marker"],
	["for with do on one line", "for ((i=0;i<1;i++)) do $c x; done"],
	["for without a list", "for i do $c x; done"],
	["brace in a default value", `echo \${x:-{}; $c x; echo }`],
	["quoted default value", `echo "\${x:-"a b"}"; $c x`],
	["case in a substitution", "echo $(case a in a) :;; esac; $c x)"],
	["comment in a substitution", "echo $(echo a # )\n$c x)"],
	["words that only look like a case", "echo do case a in\n$c x"],
	["here-document joined at its end", "cat <<EOF\nx \\\nEOF\nEOF\n$c x"],
	["here-document delimiter on the next line", "cat <<\\\nEOF\nx\nEOF\n$c x"],
	["trap", 'trap "$c" EXIT'],
	["substitution in a test", 'if [[ -n "$a" && $($c x) != b ]]; then echo a; fi'],
	["backticks in a test", "[[ -n $a || `$c x` ]]"],
	["process substitution in a test", "[[ -e <($c x) ]]"],
	["after a test", 'if [[ -n "$a" && "$b" != c ]] && $c x; then echo a; fi'],
	["after a test over two lines", '[[ -n "$a" &&\n"$b" != c ]] || $c x'],
	["after arithmetic", "(( n > 1 )) && $c x"],
	["substitution in brackets", '[ -n "$($c x)" ] && echo a'],
	["unclosed test", "[[ -n $a &&\n$c x"],
	["unclosed substitution", "echo $(echo a"],
];

const ordinary = [
	`echo \${x:-$(date)} \${y%/*} \${#z}`,
	"echo $(( $(wc -l < f) + 1 )) $((1 << 2)) $[1+2]",
	"files=( $(ls src) 'a b' ) # it's a list",
	"a[0]=5; a[$i]+=x; n+=$y",
	"if (( n > 1 )); then echo a; fi",
	"for ((i=0; i<3; i++)); do echo $i; done",
	"case $1 in (a|b) echo 1;; *.ts) echo 2;; *) echo 3; esac; echo end",
	"function f { case $1 in a) echo 1;; esac; }; f a",
	"if [[ $v =~ ^(a|b)$ ]]; then echo yes; fi",
	`cat <<EOF\nit's $(date) and \${x} (a\nEOF\necho done`,
	"cat <<'EOF' > notes\n$(r$@m x) `y`\nEOF",
	"# don't \\\necho a",
	'echo "a $(echo ")") b" \\\n  c',
	"bash script.sh $x <<< 'rm -rf x'",
	'bash $HOME/run.sh a; bash "$dir/run.sh"',
	"bash -s -- $x <<EOF\necho hi\nEOF",
	"timeout --foreground 5 make",
	"env -S 'node --test' x",
	"xargs --max-args=1 echo rm",
	"trap - EXIT; trap cleanup INT; trap '' TERM",
	"git commit -m 'rm old (file)'",
	'if [[ -n "$name" && "$name" != test ]]; then echo "$name"; fi',
	'if [[ -z "$a" || "$b" == c ]]; then echo a; fi',
	'while ! [[ ( "$a" < "$b" || "$b" > "$c" ) && ! ( -n "$d" ) ]]; do echo a; done',
	'[[ -n "$a" &&\n"$b" != c ]] && echo a',
	'echo a && [[ -n "$a" && "$b" != c ]]',
	'case "$mode" in test) npm test ;; *) echo help ;; esac',
	'f() { [[ -n "$1" && "$1" != a ]]; }',
	"if (( a < b || (b > c && $d) )); then echo a; elif (( a & 1 )); then echo b; fi",
	"while (( n < 3 && $m )) do n=$((n+1)); done",
	'if [ -n "$a" ] && [ "$b" \\< "$c" ] || [ \\( "$a" = b \\) ]; then echo a; fi',
];

describe("commands in nested regions and wrapper forms", () => {
	it.each([...denied, ...testDenied])("%s: a named command is refused", async (_, command) => {
		expect(await gate(restricted)(command)).toBe("deny");
	});

	it.each(asked)("%s: an unresolved command is asked about", async (_, command) => {
		expect(await gate(restricted)(command)).toBe("ask");
	});

	it("leaves ordinary commands alone", async () => {
		const decide = gate(restricted);
		for (const command of ordinary) expect.soft(await decide(command), command).toBe("allow");
	});

	it("changes nothing without a restriction that names the shell tool", async () => {
		for (const rules of [[], [{ tool: "*", match: "/secret/*", action: "deny" }]]) {
			const decide = gate(rules);
			for (const [, command] of [...denied, ...testDenied, ...asked])
				expect.soft(await decide(command), command).toBe("allow");
		}
	});

	it("asks about text nested or repeated too far to read", async () => {
		const decide = gate(restricted);
		for (const part of ["$(", "((", '$(( "', `\${x:-`, 'echo "$(', "a[;", "( ", "case a in a) "])
			expect.soft(await decide(part.repeat(600)), part).toBe("ask");
		expect(await decide(`sudo ${"--other ".repeat(600)}x`)).toBe("ask");
	});
});
