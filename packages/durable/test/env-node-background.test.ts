import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getOrThrow } from "../src/env/index.ts";
import { NodeExecutionEnv } from "../src/env/node.ts";

/** Unix only: the commands use process ids as a POSIX shell knows them. */
describe.skipIf(process.platform === "win32")("NodeExecutionEnv background processes", () => {
	let dir: string;
	let pidFile: string;
	let env: NodeExecutionEnv;

	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), "pi-durable-env-background-"));
		pidFile = join(dir, "pid");
		env = new NodeExecutionEnv({ cwd: dir });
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

	const runInBackground = (script: string) => `"${process.execPath}" -e "${script}" & echo $! > "${pidFile}"`;

	it("settles about a second after the command exited while a background process keeps writing", async () => {
		const ticker = runInBackground("setInterval(() => console.log('tick'), 20)");
		let output = "";
		const startedAt = performance.now();
		const result = getOrThrow(
			await env.exec(
				`${ticker}; sleep 0.3; seq 1 20000; exit 3`,
				{
					onOutput: (text) => {
						output += text;
					},
				},
				BACKGROUND_CONTEXT,
			),
		);
		const elapsed = performance.now() - startedAt;

		expect(result).toEqual({ exitCode: 3, outputCut: true });
		expect(elapsed).toBeGreaterThan(1000);
		expect(elapsed).toBeLessThan(4000);
		// A tick can land in the middle of a line, between two writes of `seq`.
		const own = output.replaceAll("tick\n", "").trim().split("\n");
		expect(own).toHaveLength(20000);
		expect(own.at(-1)).toBe("20000");
		const pid = Number(readFileSync(pidFile, "utf8"));
		expect(() => process.kill(pid, 0)).not.toThrow();
	});

	it("does not end a background process that writes after the call settled", async () => {
		const marker = join(dir, "survived");
		const script = [
			"let n = 0;",
			"setTimeout(() => setInterval(() => {",
			"console.log('late'); console.error('late');",
			`if (++n === 5) { require('fs').writeFileSync('${marker}', 'yes'); process.exit(0); }`,
			"}, 50), 1000);",
		].join(" ");
		let output = "";
		const result = getOrThrow(
			await env.exec(
				`${runInBackground(script)}; echo started`,
				{
					onOutput: (text) => {
						output += text;
					},
				},
				BACKGROUND_CONTEXT,
			),
		);
		expect(result).toEqual({ exitCode: 0 });
		expect(existsSync(marker)).toBe(false);
		await vi.waitFor(() => expect(existsSync(marker)).toBe(true), { timeout: 10_000, interval: 50 });
		expect(output).toBe("started\n");
	});
});
