// Compare argument vectors, not the stdout left after pipes and redirects.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { simpleCommands } from "../../src/layers/shell-simple.ts";

const names = ["probeA", "probeB", "probeFail"];
const count = 3584;

function generate() {
	let seed = 0x64c012;
	function pick(items: string[]) {
		seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
		return items[Math.floor((seed / 2 ** 32) * items.length)];
	}
	const fragments = [
		"hi",
		"-n",
		"7",
		"./src",
		"--",
		"x=y",
		"'a b'",
		'"a; b"',
		"'it''s'",
		"''",
		`x" y"`,
		`'$x'`,
		"'a|b'",
		`"*?"`,
		"'\\'",
		"하나",
	];
	const redirects = ["", "2>&1", "2>& 1", "2>/dev/null", "> /dev/null", "&>/dev/null", ">& /dev/null", "< /dev/null"];
	const invalid = ["#", "!", "\\x", "$var", "(", "{x}", "&", "|&", "`", "$'x'", "\r", "\x01", "'", '"'];
	const accepted: { text: string; commands: string[][] }[] = [];
	for (let i = 0; i < count; i++) {
		const separator = pick(["", "", "", " | ", "&&", " || ", "; ", "\n"]);
		const first = separator === " || " ? names[2] : names[0];
		const args = `${pick([" ", "\t"])}${pick(fragments)}${pick([" ", "", "  "])}${pick(fragments)}`;
		const suffix = pick(["", " ", "\t", ` ${pick(invalid)}`, ` ${pick(invalid)}`]);
		const second = separator ? `${separator}${names[1]} ${pick(fragments)}` : "";
		const text = `${first}${args} ${pick(redirects)}${second}${suffix}`;
		const commands = simpleCommands(text);
		if (commands) accepted.push({ text, commands });
	}
	return accepted;
}

it("accepts ordinary commands without requiring the test stand-ins", () => {
	for (const text of [
		"git status",
		"git status 2>&1 | head -n 5",
		"npm test -- --run x",
		"ls -la src/*.ts",
		'grep -rn "a b" src',
		"echo 'it''s'",
	]) {
		expect(simpleCommands(text), text).toBeDefined();
	}
});

it("agrees with bash and zsh on every generated simple command", () => {
	const accepted = generate();
	expect(accepted.length).toBeGreaterThan(count / 2);
	expect(accepted.length).toBeLessThan(count);
	console.log(`Simple commands: ${accepted.length}/${count} (${((100 * accepted.length) / count).toFixed(1)}%)`);
	const root = mkdtempSync(join(tmpdir(), "shell-comparison-"));
	try {
		const bin = join(root, "bin");
		const cwd = join(root, "empty");
		mkdirSync(bin);
		mkdirSync(cwd);
		for (const name of names) {
			// Source each stand-in via PATH in a shell function to avoid forking per word vector.
			writeFileSync(
				join(bin, name),
				`#!/bin/sh\nprintf '%s\\0' '${name}' "$@" 'ENDARG' >&3\nreturn ${name === names[2] ? 1 : 0}\n`,
				{ mode: 0o700 },
			);
		}
		for (const shell of ["/bin/bash", "/bin/zsh"]) {
			if (!existsSync(shell)) throw new Error(`Shell comparison requires ${shell}`);
			for (let i = 0; i < accepted.length; i += 200) {
				const batch = accepted.slice(i, i + 200);
				const probes = names.map((name) => `${name}() { . ${name}; }`).join("\n");
				const input = `exec 3>&1\n${probes}\n${batch.map(({ text }) => `${text}\nprintf 'END\\n' >&3\n`).join("")}`;
				const result = execFileSync(shell, shell.endsWith("zsh") ? ["-f"] : ["--norc", "--noprofile"], {
					cwd,
					env: { PATH: bin, HOME: cwd },
					input,
					encoding: "utf8",
					timeout: 10000,
				});
				const records = result.split("END\n");
				expect(records.pop()).toBe("");
				expect(records).toHaveLength(batch.length);
				for (const [index, { text, commands }] of batch.entries()) {
					// Pipeline processes may finish in either order; probeB is always the right side.
					const actual = records[index]
						.split("\0ENDARG\0")
						.slice(0, -1)
						.map((record) => record.split("\0"));
					if (text.includes(" | ") && actual[0]?.[0] === names[1]) actual.reverse();
					expect(actual, `${shell}: ${text}`).toEqual(commands);
				}
			}
		}
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
}, 60000);
