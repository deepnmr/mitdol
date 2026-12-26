// The real program: keys from commands stay hidden, echoed arguments are masked, and unsaved work is reported.
import { spawn } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, it } from "vitest";

const source = new URL("../../src/", import.meta.url);
const cliPath = fileURLToPath(new URL("cli.ts", source));
const sourceResolverUrl = new URL("experimental/source-resolver.ts", source).href;
const TIMEOUT = 20_000;

let dir: string;
let agentDir: string;
let server: Server | undefined;
beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "cred-cli-"));
	agentDir = join(dir, "agent");
	mkdirSync(agentDir, { mode: 0o700 });
});
afterEach(async () => {
	if (server) await new Promise((done) => server!.close(done));
	server = undefined;
	rmSync(dir, { recursive: true, force: true });
});

function start(args: string[]) {
	const child = spawn(process.execPath, ["--import", sourceResolverUrl, cliPath, "--agent-dir", agentDir, ...args], {
		cwd: dir,
		env: { ...process.env, PI_OFFLINE: "1" },
		stdio: ["pipe", "pipe", "pipe"],
	});
	const output = { stdout: "", stderr: "" };
	const waiting = new Set<() => void>();
	const check = () => {
		for (const wake of waiting) wake();
	};
	for (const name of ["stdout", "stderr"] as const) {
		child[name].on("data", (chunk) => {
			output[name] += chunk.toString();
			check();
		});
	}
	const closed = new Promise<number | null>((done, reject) => {
		child.on("error", reject);
		child.on("close", done);
	});
	/** Settles when the output satisfies the condition, or fails when the program ends first. */
	const until = (condition: () => boolean) =>
		new Promise<void>((done, reject) => {
			const wake = () => {
				if (!condition()) return;
				waiting.delete(wake);
				done();
			};
			waiting.add(wake);
			void closed.then(() => reject(new Error(`ended early: ${output.stderr}`)));
			wake();
		});
	return { child, output, closed, until };
}

async function run(args: string[]) {
	const { child, output, closed } = start(args);
	child.stdin.end();
	return { code: await closed, ...output, all: output.stdout + output.stderr };
}

function sessionFiles(): string[] {
	const files: string[] = [];
	const sessions = join(agentDir, "sessions");
	if (existsSync(sessions)) {
		for (const entry of readdirSync(sessions, { recursive: true, encoding: "utf8" })) {
			if (entry.endsWith(".jsonl")) files.push(join(sessions, entry));
		}
	}
	return files;
}

type Reply = { text: string } | { command: string };

/** A local OpenAI-style server whose replies are chosen per request, configured in models.json. */
async function serveModel(apiKey: string, reply: (request: number) => Reply): Promise<string[]> {
	const authorizations: string[] = [];
	server = createServer((request, response) => {
		request.resume();
		request.on("end", () => {
			authorizations.push(request.headers.authorization ?? "");
			const answer = reply(authorizations.length);
			const delta =
				"text" in answer
					? { role: "assistant", content: answer.text }
					: {
							role: "assistant",
							tool_calls: [
								{
									index: 0,
									id: "call_1",
									type: "function",
									function: { name: "bash", arguments: JSON.stringify({ command: answer.command }) },
								},
							],
						};
			const chunk = (choice: object) =>
				`data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", created: 1, model: "m", choices: [{ index: 0, ...choice }] })}\n\n`;
			response.writeHead(200, { "content-type": "text/event-stream" });
			response.end(
				`${chunk({ delta, finish_reason: null })}${chunk({ delta: {}, finish_reason: "text" in answer ? "stop" : "tool_calls" })}data: [DONE]\n\n`,
			);
		});
	});
	await new Promise<void>((done) => server!.listen(0, "127.0.0.1", done));
	const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
	writeFileSync(
		join(agentDir, "models.json"),
		JSON.stringify({ providers: { fake: { baseUrl, api: "openai-completions", apiKey, models: [{ id: "m" }] } } }),
	);
	writeFileSync(join(agentDir, "settings.json"), JSON.stringify({ defaultProvider: "fake", defaultModel: "m" }));
	return authorizations;
}

/** A command that prints `value` without holding it in its own text, and leaves one line per run in a file. */
function printing(value: string): { config: string; runs: () => number; source: string } {
	const source = join(dir, "source.txt");
	const log = join(dir, "runs.txt");
	writeFileSync(source, value);
	return {
		config: `!echo run >> '${log}'; cat '${source}'`,
		runs: () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").length : 0),
		source,
	};
}

it(
	"068-3 hides a models.json key that came from a command in the output, the session file and JSON events",
	async () => {
		const key = "command-output-key-0123456789";
		const command = printing(key);
		const authorizations = await serveModel(command.config, (request) =>
			request === 1 ? { command: `echo "key is $(cat '${command.source}')"` } : { text: `the key is ${key}` },
		);
		const { code, all, stdout } = await run(["--mode", "json", "-p", "show the key"]);
		expect(code, all).toBe(0);
		expect(authorizations).toEqual([`Bearer ${key}`, `Bearer ${key}`]);
		expect(command.runs()).toBe(authorizations.length);
		expect(stdout).toContain("key is [redacted]");
		expect(all).not.toContain(key);
		const [file] = sessionFiles();
		expect(readFileSync(file, "utf8")).toContain("key is [redacted]");
		expect(readFileSync(file, "utf8")).not.toContain(key);
	},
	TIMEOUT,
);

const KEY = "echoed-argument-key-0123456789";
it.each([
	["install, joined", ["install", `--api-key=${KEY}`, "x"]],
	["install, separate", ["install", "x", "--api-key", KEY]],
	["install, stray value", ["install", "x", KEY, "--api-key", KEY]],
	["remove, joined", ["remove", `--api-key=${KEY}`]],
	["config, joined", ["config", `--api-key=${KEY}`]],
	["config, separate", ["config", "--api-key", KEY]],
	["config, stray value", ["config", KEY, "--api-key", KEY]],
	["mcp, joined", ["mcp", `--api-key=${KEY}`]],
	["mcp, separate", ["mcp", "--api-key", KEY]],
	["mcp, stray value", ["mcp", KEY, "--api-key", KEY]],
	["mcp add, unknown option", ["mcp", "add", "x", `--token=${KEY}`]],
	["mcp add, env without a name", ["mcp", "add", "x", "--env", KEY, "--", "server"]],
	["mcp add, header without a name", ["mcp", "add", "x", "--url", "http://127.0.0.1:9", "--header", KEY]],
	["install, login in the source", ["install", `https://user:${KEY}@127.0.0.1:9/x.git`]],
])(
	"209-2 never prints a credential given as an argument: %s",
	async (_name, args) => {
		const { code, all } = await run(args);
		expect(code, all).toBe(1);
		expect(all.trim()).not.toBe("");
		expect(all).not.toContain(KEY);
	},
	TIMEOUT,
);

it(
	"209-2 hides header and environment values of a configured MCP server when it fails",
	async () => {
		const script = "process.stderr.write([process.env.API_KEY, process.env.FROM_COMMAND].join(' ')); process.exit(1)";
		const fromCommand = "mcp-command-output-0123456789";
		const command = printing(fromCommand);
		writeFileSync(
			join(agentDir, "mcp.json"),
			JSON.stringify({
				mcpServers: {
					broken: {
						command: process.execPath,
						args: ["-e", script, "--", "--token", "mcp-argument-0123456789"],
						env: { API_KEY: KEY, FROM_COMMAND: command.config },
					},
				},
			}),
		);
		for (const [index, args] of [
			["mcp", "list"],
			["mcp", "list", "--json"],
		].entries()) {
			const { code, all } = await run(args);
			expect(code, all).toBe(1);
			expect(all).toContain("[redacted] [redacted]");
			for (const value of [KEY, fromCommand, "mcp-argument-0123456789"]) expect.soft(all).not.toContain(value);
			expect(command.runs()).toBe(index + 1);
		}
	},
	TIMEOUT,
);

it.each([
	["list", ["mcp", "list"]],
	["list as JSON", ["mcp", "list", "--json"]],
	["add", ["mcp", "add", "other", "--", "server"]],
	["remove", ["mcp", "remove", "server"]],
])(
	"068-2 names a broken mcp.json, the place and the reason without quoting it: mcp %s",
	async (_name, args) => {
		const token = "sec7xDummyMcpKeyQzwv0123456789";
		const path = join(agentDir, "mcp.json");
		const unquoted = `    "server": { "command": "x", "env": { "API_KEY": `;
		const unfinished = `{"mcpServers": {"server": {"url": "http://127.0.0.1:9", "headers": {"X-Key": "${token}`;
		for (const [content, problem] of [
			[
				`{\n  "mcpServers": {\n${unquoted}${token} } }\n  }\n}`,
				`line 3, column ${unquoted.length + 1} (unexpected character)`,
			],
			[`\uFEFF${unfinished}`, `line 1, column ${unfinished.length + 1} (the text ends too early)`],
		]) {
			writeFileSync(path, content);
			const { code, all } = await run(args);
			expect.soft(code, all).toBe(1);
			expect.soft(all).toContain(`${path} is not valid JSON at ${problem}`);
			const words = all.replaceAll(path, "");
			for (let i = 0; i + 5 <= token.length; i++) expect.soft(words).not.toContain(token.slice(i, i + 5));
			expect(readFileSync(path, "utf8")).toBe(content);
		}
	},
	TIMEOUT,
);

/** Puts a link to another file where the session file is. */
function replaceSessionFile(): string {
	const [file] = sessionFiles();
	const other = join(dir, "other.txt");
	writeFileSync(other, "untouched");
	rmSync(file);
	symlinkSync(other, file);
	return other;
}

it.each(["text", "json"])(
	"5a reports on stderr that recording stopped in %s mode",
	async (mode) => {
		let other = "";
		await serveModel("plain-model-key-0123456789", (request) => {
			if (request === 2) other = replaceSessionFile();
			return { text: "done" };
		});
		const { code, stderr } = await run(["--mode", mode, "-p", "first", "second"]);
		expect(code, stderr).toBe(1);
		expect(stderr.match(/no longer being saved/g)).toHaveLength(1);
		expect(readFileSync(other, "utf8")).toBe("untouched");
	},
	TIMEOUT,
);

it(
	"5a reports on stderr that recording stopped in RPC mode",
	async () => {
		let other = "";
		await serveModel("plain-model-key-0123456789", (request) => {
			if (request === 2) other = replaceSessionFile();
			return { text: "done" };
		});
		const { child, output, closed, until } = start(["--mode", "rpc"]);
		const settled = () => output.stdout.split('"type":"agent_settled"').length - 1;
		child.stdin.write(`${JSON.stringify({ id: "1", type: "prompt", message: "first" })}\n`);
		await until(() => settled() === 1);
		expect(output.stderr).not.toContain("no longer being saved");
		child.stdin.write(`${JSON.stringify({ id: "2", type: "prompt", message: "second" })}\n`);
		await until(() => settled() === 2);
		child.stdin.end();
		await closed;
		expect(output.stderr.match(/no longer being saved/g)).toHaveLength(1);
		expect(readFileSync(other, "utf8")).toBe("untouched");
	},
	TIMEOUT,
);
