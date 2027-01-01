import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { executeBashWithOperations } from "../src/core/bash-executor.ts";
import { type BashToolOutput, createBashTool, createLocalBashOperations } from "../src/core/tools/bash.ts";
import { OUTPUT_CUT_NOTICE, waitForChildProcess } from "../src/utils/child-process.ts";

const node = `"${process.execPath}"`;

/**
 * A command that leaves a process behind with `&`, which inherits the shell's output pipes. Unix only: the commands
 * use `kill` and process ids as a POSIX shell knows them.
 */
describe.skipIf(process.platform === "win32")("output of background processes a command leaves running", () => {
	let dir: string;
	let pidFile: string;

	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), "pi-background-output-"));
		pidFile = join(dir, "pid");
	});

	afterEach(() => {
		if (existsSync(pidFile)) {
			try {
				process.kill(Number(readFileSync(pidFile, "utf8")), "SIGKILL");
			} catch {
				// Already gone.
			}
		}
		rmSync(dir, { recursive: true, force: true });
	});

	/** Writes a tick every 20 ms until killed. */
	const ticker = () => `${node} -e "setInterval(() => console.log('tick'), 20)" & echo $! > "${pidFile}"`;

	function isRunning(): boolean {
		try {
			process.kill(Number(readFileSync(pidFile, "utf8")), 0);
			return true;
		} catch {
			return false;
		}
	}

	it("returns about a second after the shell exited, says the output was cut, and leaves the process running", async () => {
		const startedAt = performance.now();
		const result = await createBashTool(dir).execute("cut", { command: `${ticker()}; sleep 0.3; echo own-output` });
		const elapsed = performance.now() - startedAt;

		expect(elapsed).toBeGreaterThan(1000);
		expect(elapsed).toBeLessThan(4000);
		const text = result.content[0]?.type === "text" ? result.content[0].text : "";
		expect(text).toContain("own-output");
		expect(text.endsWith(OUTPUT_CUT_NOTICE)).toBe(true);
		const structured = (result as { structuredContent?: BashToolOutput }).structuredContent;
		expect(structured?.output_cut).toBe(true);
		expect(isRunning()).toBe(true);
	});

	it("says so for a failed command too", async () => {
		const result = await createBashTool(dir).execute("cut-fail", { command: `${ticker()}; sleep 0.3; exit 3` });
		const text = result.content[0]?.type === "text" ? result.content[0].text : "";
		expect(text).toContain(OUTPUT_CUT_NOTICE);
		expect(text).toMatch(/Command exited with code 3$/);
	});

	it("says so in the result of a command the user ran", async () => {
		const chunks: string[] = [];
		const result = await executeBashWithOperations(`${ticker()}; sleep 0.3`, dir, createLocalBashOperations(), {
			onChunk: (chunk) => chunks.push(chunk),
		});
		expect(result.exitCode).toBe(0);
		expect(result.output).toContain(OUTPUT_CUT_NOTICE);
		expect(chunks.join("")).toContain(OUTPUT_CUT_NOTICE);
	});

	it("does not end a process that writes after the command returned", async () => {
		const marker = join(dir, "survived");
		// Like a server that logs its first request: silent at first, then several writes to the inherited pipes.
		const script = [
			"let n = 0;",
			"setTimeout(() => setInterval(() => {",
			"console.log('late'); console.error('late');",
			"if (++n === 5) { require('fs').writeFileSync(process.argv[1], 'yes'); process.exit(0); }",
			"}, 50), 1000);",
		].join(" ");
		const result = await createBashTool(dir).execute("late", {
			command: `${node} -e "${script}" "${marker}" & echo $! > "${pidFile}"; echo started`,
		});
		const text = result.content[0]?.type === "text" ? result.content[0].text : "";
		// The process was silent when the command returned: nothing was cut.
		expect(text.trim()).toBe("started");
		expect(existsSync(marker)).toBe(false);

		await vi.waitFor(() => expect(existsSync(marker)).toBe(true), { timeout: 10_000, interval: 50 });
		expect(text.trim()).toBe("started");
	});

	it("collects all of the command's own output while a background process keeps writing", async () => {
		const lines = 20_000;
		const result = await createBashTool(dir).execute("own", {
			command: `${ticker()}; sleep 0.2; seq -f 'own-%.0f' 1 ${lines}`,
		});
		const structured = (result as { structuredContent?: BashToolOutput }).structuredContent;
		// A tick can land in the middle of a line, between two writes of `seq`.
		const own = structured?.output.replaceAll("tick\n", "").trim().split("\n") ?? [];
		expect(own).toHaveLength(lines);
		expect(own[0]).toBe("own-1");
		expect(own.at(-1)).toBe(`own-${lines}`);
	});

	it("does not keep this process alive for the background process", async () => {
		const source = pathToFileURL(join(import.meta.dirname, "../src/utils/child-process.ts")).href;
		const script = [
			`import { spawn } from "node:child_process";`,
			`import { waitForChildProcess } from ${JSON.stringify(source)};`,
			`const child = spawn("/bin/sh", ["-c", process.argv[1]], { detached: true, stdio: ["ignore", "pipe", "pipe"] });`,
			`await waitForChildProcess(child);`,
		].join("\n");
		const command = `sleep 30 & echo $! > "${pidFile}"`;
		const host = spawn(process.execPath, ["--input-type=module", "-e", script, command], {
			stdio: ["ignore", "ignore", "inherit"],
			cwd: import.meta.dirname,
		});
		const startedAt = performance.now();
		expect(await waitForChildProcess(host)).toBe(0);
		expect(performance.now() - startedAt).toBeLessThan(10_000);
		expect(isRunning()).toBe(true);
	});
});
