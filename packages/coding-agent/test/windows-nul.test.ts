import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { redirectNulToDevNull } from "../src/core/tools/windows-nul.ts";

describe("redirectNulToDevNull", () => {
	it.each([
		["echo x > nul", "echo x > /dev/null"],
		["echo x >nul 2>nul", "echo x >/dev/null 2>/dev/null"],
		["echo x >NUL 2>&1", "echo x >/dev/null 2>&1"],
		["make >>nul; ls", "make >>/dev/null; ls"],
		["make &> nul && ls", "make &> /dev/null && ls"],
		["make >& nul", "make >& /dev/null"],
		["make >| nul", "make >| /dev/null"],
		["(make > nul)", "(make > /dev/null)"],
		["make 2>nul | grep x\nls >nul", "make 2>/dev/null | grep x\nls >/dev/null"],
		["echo 'it > nul' \"a > nul\" > nul # > nul", "echo 'it > nul' \"a > nul\" > /dev/null # > nul"],
	])("%s", (command, expected) => {
		expect(redirectNulToDevNull(command)).toBe(expected);
	});

	it.each([
		"echo nul",
		"echo x > nul.txt",
		"echo x > nullable",
		"echo x > ./nul",
		"echo x > nul/file",
		"cat < nul",
		"echo x \\> nul",
		'echo "a > nul"',
		"# make > nul",
		"cat <<EOF\na > nul\nEOF",
		"[[ a > nul ]]",
		"echo $((a > nul))",
		"echo $'it\\'s' > nul",
		'echo "$(echo "x" > nul)" > nul',
		"echo x > /dev/null",
	])("leaves %j", (command) => {
		expect(redirectNulToDevNull(command)).toBe(command);
	});

	it.skipIf(process.platform === "win32")("gives commands bash runs without creating a file", () => {
		const dir = mkdtempSync(join(tmpdir(), "windows-nul-"));
		try {
			const command = redirectNulToDevNull("echo a > nul; ls missing 2>nul; echo b &>nul; echo c >& nul; echo end");
			expect(execFileSync("bash", ["-c", command], { cwd: dir, encoding: "utf8" })).toBe("end\n");
			expect(readdirSync(dir)).toEqual([]);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
