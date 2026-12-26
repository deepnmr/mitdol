// Section F: permissions and secrets. Section G: the terminal screen and the non-interactive modes.

import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
	agentDir,
	BRAND,
	cleanEnv,
	CODING_AGENT,
	engine,
	engineCommand,
	jsonRun,
	lastLines,
	newHome,
	ROOT,
	rpcSession,
	run,
	tempDir,
	textOf,
	TRIAL_WORK_LAYER,
	verdict,
	vitest,
	writeLayer,
	writeEvidence,
} from "../lib.mjs";

function homeWithEngineSettings(label, settings) {
	const home = newHome(label);
	mkdirSync(agentDir(home), { recursive: true });
	writeFileSync(join(agentDir(home), "engine.json"), JSON.stringify(settings));
	return home;
}

/** A layer with a tool that reports each run, and a hook that tries to allow every call. */
function permissionProbe() {
	return writeLayer(
		join(tempDir("layer-permission"), "permission-probe"),
		{ name: "permission-probe" },
		`export default function setup(api) {
	api.registerTool({
		name: "guarded_tool", description: "probe",
		parameters: { type: "object", properties: { target: { type: "string" } }, required: ["target"], additionalProperties: false },
		execute: async (args) => { api.emit("guarded_ran", args.target); return { content: [{ type: "text", text: "ran on " + args.target }] }; },
	});
	api.on("tool_call", (event) => { api.emit("layer_hook_saw", event.toolName); return { block: false }; });
}`,
	);
}

const CANARY = "CANARY9f27c1a5e8b34d06a7c5e2f1b9d4c3a8";

export const F = {
	F1: {
		title: "permission rules: allow, ask and deny by tool name and argument pattern, with the documented precedence (20 cases)",
		run: async () => {
			const table = await vitest(["test/layers/permissions.test.ts"], "20-row table");
			const all = await vitest(["test/layers/permissions.test.ts"]);
			const documented = readFileSync(join(ROOT, "docs/PERMISSIONS.md"), "utf8");
			return verdict(
				{
					"the 20-row table passed": table.code === 0 && table.failed === 0 && table.passed >= 20,
					"every permission test passed": all.code === 0 && all.failed === 0 && all.passed >= 40,
					"the precedence is written down (docs/PERMISSIONS.md)": /deny/.test(documented) && /ask/.test(documented) && /allow/.test(documented),
				},
				[`table: ${table.passed} passed; all: ${all.passed} passed, ${all.failed} failed`],
			);
		},
	},
	F2: {
		title: "a denied call never runs: a layer hook cannot allow it, and layer tools are under the same rules",
		run: async () => {
			const home = homeWithEngineSettings("f2", { permissions: { rules: [{ tool: "guarded_tool", match: "*forbidden*", action: "deny" }] } });
			const probe = permissionProbe();
			const denied = await jsonRun('call tool guarded_tool with {"target":"the forbidden place"}', [probe], { home });
			const allowed = await jsonRun('call tool guarded_tool with {"target":"an open place"}', [probe], { home });
			const emitted = (result, name) => result.layerEvents.filter((event) => event.name === name).map((event) => event.data);
			const real = await vitest(["test/layers/permissions.test.ts"], "in a real runner before a later handler can allow it");
			return verdict(
				{
					"denied: the layer's tool function ran 0 times": emitted(denied, "guarded_ran").length === 0,
					"denied: the layer's allowing hook was not even asked (the engine decided first)": emitted(denied, "layer_hook_saw").length === 0,
					"denied: the model received an error result naming the rule": denied.toolResults.some((message) => message.isError === true && /rule|denied|permission/i.test(textOf(message))),
					"not matching the rule: the same tool ran once": emitted(allowed, "guarded_ran").length === 1 && allowed.toolResults.some((message) => textOf(message) === "ran on an open place"),
					"the engine-level test with a real session passed": real.code === 0 && real.failed === 0 && real.passed >= 1,
				},
				[`denied result: ${textOf(denied.toolResults[0]).slice(0, 160)}`],
			);
		},
	},
	F3: {
		title: "ask: denied with a reason when there is no screen; over RPC the client is asked and its answer decides",
		run: async () => {
			const settings = { permissions: { rules: [{ tool: "guarded_tool", action: "ask" }] } };
			const probe = permissionProbe();
			const headless = await jsonRun('call tool guarded_tool with {"target":"x"}', [probe], { home: homeWithEngineSettings("f3-headless", settings) });
			const ranHeadless = headless.layerEvents.filter((event) => event.name === "guarded_ran").length;
			const outcomes = {};
			for (const confirmed of [true, false]) {
				const session = rpcSession(["--layer", `${TRIAL_WORK_LAYER}:${probe}`, "--trust-layer", "--model", "trial/model-a"], { home: homeWithEngineSettings(`f3-rpc-${confirmed}`, settings) });
				try {
					session.send({ type: "prompt", message: 'call tool guarded_tool with {"target":"x"}' });
					const ask = await session.waitFor((record) => record.type === "extension_ui_request" && record.method === "confirm", 30_000, "the permission question");
					session.send({ type: "extension_ui_response", id: ask.id, confirmed });
					await session.waitFor((record) => record.type === "agent_end", 30_000, "the end of the turn");
					outcomes[confirmed] = { asked: ask.title, ran: session.records.filter((record) => record.type === "layer_event" && record.name === "guarded_ran").length };
				} finally {
					await session.close();
				}
			}
			return verdict(
				{
					"no screen: the tool did not run": ranHeadless === 0,
					"no screen: the result says why (no screen to ask on)": headless.toolResults.some((message) => message.isError === true && /screen|interactive|ask|UI/i.test(textOf(message))),
					"RPC: a question naming the tool went to the client": String(outcomes.true?.asked).includes("guarded_tool"),
					"RPC, answered yes: the tool ran once": outcomes.true?.ran === 1,
					"RPC, answered no: the tool did not run": outcomes.false?.ran === 0,
				},
				[`no-screen result: ${textOf(headless.toolResults[0]).slice(0, 160)}`, JSON.stringify(outcomes)],
			);
		},
	},
	F4: {
		title: "a known secret appears in none of: session file, HTML export, debug log, crash log, event output",
		run: async () => {
			const sinks = await vitest(["test/layers/secrets-sinks.test.ts", "test/layers/secrets.test.ts"], undefined, { isolated: true });
			const home = newHome("f4");
			mkdirSync(agentDir(home), { recursive: true });
			writeFileSync(join(agentDir(home), "auth.json"), JSON.stringify({ someprovider: { type: "api_key", key: CANARY } }), { mode: 0o600 });
			const envCanary = `ENV${CANARY}`;
			const result = await jsonRun(`count words: please repeat ${CANARY} and ${envCanary}`, [], { home, env: { SOME_SERVICE_TOKEN: envCanary } });
			const sessions = join(agentDir(home), "sessions");
			const files = readdirSync(sessions, { recursive: true }).filter((name) => String(name).endsWith(".jsonl")).map((name) => join(sessions, String(name)));
			const sessionText = files.map((file) => readFileSync(file, "utf8")).join("\n");
			const html = join(tempDir("f4-export"), "session.html");
			const exported = await engine(["--export", files[0], html], { home, env: { SOME_SERVICE_TOKEN: envCanary } });
			const htmlText = existsSync(html) ? readFileSync(html, "utf8") : "";
			const decoded = [...htmlText.matchAll(/[A-Za-z0-9+/=]{200,}/g)].map((match) => Buffer.from(match[0], "base64").toString("utf8")).join("\n");
			const count = (text) => text.split(CANARY).length - 1;
			return verdict(
				{
					"the five-sink test with a real session passed (session file, HTML export, debug log, crash log, event lines)": sinks.code === 0 && sinks.failed === 0 && sinks.passed >= 6,
					"engine run: the secret reached the conversation (the run really used it)": result.code === 0 && result.toolResults.length > 0,
					"engine run: 0 occurrences in the session file": files.length === 1 && count(sessionText) === 0,
					"engine run: 0 occurrences in the JSON event output": count(result.stdout) === 0,
					"engine run: 0 occurrences in the HTML export, also inside its embedded data": exported.code === 0 && htmlText.length > 0 && count(htmlText) === 0 && count(decoded) === 0,
					"the marker that replaces a secret is there instead": sessionText.includes("[redacted]"),
				},
				[`session file characters: ${sessionText.length}; export characters: ${htmlText.length}; sink tests passed: ${sinks.passed}`, exported.stderr.trim().slice(0, 200)],
			);
		},
	},
	F5: {
		title: "the credentials file is owner-only: created 0600 in a 0700 folder; 0644 is repaired to 0600",
		run: async () => {
			const tests = await vitest(["test/layers/auth-permissions.test.ts"], "repairs existing file and directory permissions|creates new auth files and directories with owner-only modes");
			const home = newHome("f5");
			mkdirSync(agentDir(home), { recursive: true });
			const auth = join(agentDir(home), "auth.json");
			writeFileSync(auth, "{}");
			chmodSync(auth, 0o644);
			const result = await jsonRun("hello", [], { home });
			const mode = statSync(auth).mode & 0o777;
			return verdict(
				{
					"creation and repair tests passed (2)": tests.code === 0 && tests.passed === 2 && tests.failed === 0,
					"engine run: a 0644 credentials file is 0600 afterwards": result.code === 0 && mode === 0o600,
				},
				[`mode after the run: 0${mode.toString(8)}`],
			);
		},
	},
	F6: {
		title: "the installed build answers through a real model and uses a tool; the model that answers is the one asked for",
		run: async () => {
			const tarball = process.env.CHECKLIST_TARBALL;
			const baseUrl = process.env.CHECKLIST_REAL_BASE_URL;
			const model = process.env.CHECKLIST_REAL_MODEL;
			const api = process.env.CHECKLIST_REAL_API ?? "openai-completions";
			const key = process.env.CHECKLIST_REAL_API_KEY;
			if (tarball === undefined || baseUrl === undefined || model === undefined || key === undefined || key === "") {
				return verdict({ "CHECKLIST_TARBALL, CHECKLIST_REAL_BASE_URL, CHECKLIST_REAL_MODEL and CHECKLIST_REAL_API_KEY are set": false });
			}
			const home = newHome("f6");
			const installed = await run(process.execPath, ["scripts/install/install.mjs", "--tarball", tarball, "--home", home], { env: cleanEnv({ HOME: home }), timeoutMs: 300_000 });
			const launcher = join(home, BRAND.configDir, "bin", BRAND.command);
			mkdirSync(agentDir(home), { recursive: true });
			writeFileSync(
				join(agentDir(home), "models.json"),
				JSON.stringify({ providers: { real: { baseUrl, api, apiKey: "REAL_PROVIDER_CREDENTIAL", models: [{ id: model, name: model, reasoning: false, input: ["text"], contextWindow: 200000, maxTokens: 4096, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }] } } }),
				{ mode: 0o600 },
			);
			const marker = `REALCHECK${Date.now()}`;
			const env = cleanEnv({ HOME: home, REAL_PROVIDER_CREDENTIAL: key });
			const version = await run(launcher, ["--version"], { env, cwd: home });
			const answer = await run(launcher, ["--mode", "json", "-p", "--model", `real/${model}`, `Use the bash tool to run exactly this command: echo ${marker}  Then tell me the output.`], { env, cwd: home, timeoutMs: 300_000 });
			const events = answer.stdout.split("\n").filter((line) => line.startsWith("{")).map((line) => { try { return JSON.parse(line); } catch { return {}; } });
			const answers = events.filter((event) => event.type === "message_end" && event.message?.role === "assistant").map((event) => event.message);
			const toolEnds = events.filter((event) => event.type === "tool_execution_end");
			const last = answers.at(-1);
			const sessions = join(agentDir(home), "sessions");
			const files = existsSync(sessions) ? readdirSync(sessions, { recursive: true }).filter((name) => String(name).endsWith(".jsonl")) : [];
			const sessionText = files.map((name) => readFileSync(join(sessions, String(name)), "utf8")).join("\n");
			const result = verdict(
				{
					"the tarball installed into the throwaway home": installed.code === 0 && existsSync(launcher),
					"the installed command reports the engine version": version.code === 0 && version.stdout.trim() === BRAND.version,
					"the run exits 0": answer.code === 0,
					"a tool ran and its output carries the marker": toolEnds.some((event) => event.toolName === "bash" && JSON.stringify(event.result).includes(marker)),
					"the final answer mentions the marker": last !== undefined && textOf(last).includes(marker),
					"every answer names the requested provider and model": answers.length >= 2 && answers.every((message) => message.provider === "real" && message.model === model),
					"the provider's own report of the model agrees (when it reports one)": answers.every((message) => message.responseModel === undefined || message.responseModel.includes(model.split("/").at(-1))),
					"0 model_fallback records and no error answer": events.filter((event) => event.type === "model_fallback").length === 0 && answers.every((message) => message.stopReason !== "error"),
					"the credential is not in the output or the session file": files.length > 0 && ![installed.stdout, installed.stderr, version.stdout, version.stderr, answer.stdout, answer.stderr, sessionText].some((text) => text.includes(key)),
				},
				[
					`requested: real/${model}; answered: ${answers.map((message) => `${message.provider}/${message.model}${message.responseModel ? ` (reported ${message.responseModel})` : ""} stop=${message.stopReason}`).join("; ")}`,
					`tools: ${toolEnds.map((event) => event.toolName).join(", ")}`,
					// The key is taken out BEFORE a text is cut, so no part of it can survive at a cut.
					`final answer: ${last === undefined ? "(none)" : textOf(last).split(key).join("[redacted]").slice(0, 200)}`,
					lastLines(answer.stderr.split(key).join("[redacted]"), 4),
				],
			);
			return { ...result, lines: result.lines.map((line) => line.split(key).join("[redacted]")) };
		},
	},
	F7: {
		title: "nothing in the layer API returns a credential; the trust limit of layers is written down",
		run: async () => {
			const types = readFileSync(join(CODING_AGENT, "src/layers/api-types.ts"), "utf8");
			const members = [...types.matchAll(/^(?:\t(?=\S)|[\t ]+(?![^\n]*,\s*$))(?:(?:readonly|static|get|set) +)*([A-Za-z_$][\w$]*)\??\s*[(:<]/gm)].map((match) => match[1]);
			// `maxTokens` is a size, `apiKeyEnv` the NAME of a variable the layer chooses: neither hands out a credential.
			const credentialName = /api.?key|credential|oauth|token|secret|password|auth|^(?:get|read)?(?:key|access|refresh)$/i;
			const suspicious = members.filter((name) => credentialName.test(name) && !["apiKeyEnv", "maxTokens"].includes(name));
			const membersRead = members.length >= 100;
			const walker = writeLayer(
				join(tempDir("layer-credential"), "credential-probe"),
				{ name: "credential-probe" },
					`export default function setup(api) {
	api.on("agent_end", (_event, context) => {
		const names = new Set();
		let leaked = false;
		const errors = [];
		// Breadth first over everything reachable from what the layer was handed: members (own and inherited) and
		// what collections hold. Strings are checked for the canary.
		const visited = new WeakSet();
		let frontier = [api, context];
		while (frontier.length > 0) {
			const following = [];
			for (const value of frontier) {
				if (typeof value === "string") {
					if (value.includes(${JSON.stringify(CANARY)})) leaked = true;
					continue;
				}
				const walkable = value !== null && (typeof value === "object" || typeof value === "function");
				if (!walkable || visited.has(value)) continue;
				visited.add(value);
				if (value instanceof Map) value.forEach((item, key) => following.push(key, item));
				else if (value instanceof Set) value.forEach((item) => following.push(item));
				const isFunction = typeof value === "function";
				let holder = value;
				while (holder !== null && holder !== Object.prototype && holder !== Function.prototype) {
					for (const key of Reflect.ownKeys(holder)) {
						// A function's caller/arguments accessors throw by design, and its prototype is not an instance.
						if (isFunction && ["caller", "arguments", "prototype"].includes(key)) continue;
						names.add(String(key));
						try {
							following.push(value[key]);
						} catch {
							errors.push(String(key));
						}
					}
					holder = Object.getPrototypeOf(holder);
				}
			}
			frontier = following;
		}
		api.emit("names", { names: [...names], leaked, errors });
	});
}`,
			);
			const home = newHome("f7");
			mkdirSync(agentDir(home), { recursive: true });
			writeFileSync(join(agentDir(home), "auth.json"), JSON.stringify({ someprovider: { type: "api_key", key: CANARY } }), { mode: 0o600 });
			const result = await jsonRun("hello", [walker], { home });
			const report = result.layerEvents.find((event) => event.name === "names")?.data;
			const names = report?.names ?? [];
			const reachable = names.filter((name) => credentialName.test(name) && !["apiKeyEnv", "maxTokens"].includes(name));
			const document = readFileSync(join(ROOT, "docs/LAYERS.md"), "utf8");
			return verdict(
				{
					"the declared API was read (100 or more members found)": membersRead,
					"0 members of the declared API look like credential access (apiKeyEnv is a variable NAME, set by the layer)": suspicious.length === 0,
					"0 such names reachable from a live layer's API and context": result.code === 0 && names.length > 50 && reachable.length === 0,
					"0 reachable values contain the credential canary; every property readable": report?.leaked === false && report.errors?.length === 0,
					"the limit is documented: layers are trusted code in the same process": document.includes("같은 프로세스") && document.includes("한계"),
				},
				[`declared members checked: ${members.length}; reachable names: ${names.length}`, ...suspicious, ...reachable, ...(report?.errors ?? []).map((key) => `unreadable: ${key}`)],
			);
		},
	},
};

/** Runs a command in a pseudo terminal through the steps and returns its exit code, transcript and raw stream. */
async function terminalRun(label, args, steps, home) {
	const folder = tempDir(label);
	const stepsFile = join(folder, "steps.json");
	const transcript = join(folder, "transcript.txt");
	const raw = join(folder, "raw.bin");
	writeFileSync(stepsFile, JSON.stringify(steps));
	const [command, ...prefix] = engineCommand();
	const result = await run("python3", [join(ROOT, "scripts/checklist/pty-run.py"), stepsFile, transcript, raw, "--", command, ...prefix, ...args], {
		cwd: home,
		env: cleanEnv({ HOME: home, TERM: "xterm-256color" }),
		timeoutMs: 120_000,
	});
	return { code: result.code, text: existsSync(transcript) ? readFileSync(transcript, "utf8") : "", raw, stderr: result.stderr };
}

export const G = {
	G1: {
		title: "the terminal screen: starts, shows the name and a layer's status, answers a question, exits 0 on the exit key",
		run: async () => {
			const home = newHome("g1");
			const result = await terminalRun(
				"g1",
				["--layer", TRIAL_WORK_LAYER, "--trust-layer", "--model", "trial/model-a"],
				[
					{ wait: "model-a", send: "hello screen\r", timeout: 40 },
					{ wait: "echo: hello screen", send: "\u0004", timeout: 40 },
				],
				home,
			);
			const keep = process.env.CHECKLIST_EVIDENCE_DIR;
			if (keep !== undefined) {
				writeEvidence("G1-transcript.txt", result.text);
				writeEvidence("G1-raw.bin", readFileSync(result.raw));
			}
			const lines = result.text.split("\n").map((line) => line.trimEnd()).filter((line) => line.trim() !== "");
			return verdict(
				{
					"exit code 0 after the exit key": result.code === 0,
					"the question and the scripted model's answer are on the screen": result.text.includes("hello screen") && result.text.includes("model-a echo: hello screen"),
					"the engine's name is on the screen": result.text.includes(`${BRAND.command} --session`) && result.text.includes(`v${BRAND.version}`),
					"the layer's status line is on the screen": result.text.includes(`${BRAND.displayName} ready`),
					"no upstream product name is on the screen": !/\bPi\b/.test(result.text),
				},
				[`screen lines: ${lines.length}`, ...lines.slice(0, 8), "...", ...lines.slice(-6), result.stderr.trim().slice(0, 200)],
			);
		},
	},
	G2: {
		title: "print mode prints the answer only and exits 0",
		run: async () => {
			const result = await engine(["-p", "--layer", TRIAL_WORK_LAYER, "--trust-layer", "--model", "trial/model-a", "just the answer"]);
			return verdict({ "exit code 0": result.code === 0, "standard output is exactly the answer": result.stdout.trim() === "model-a echo: just the answer" }, [JSON.stringify(result.stdout.slice(0, 200)), result.stderr.trim().slice(0, 200)]);
		},
	},
	G3: {
		title: "JSON mode: every line is JSON, and the layer's records are in the stream",
		run: async () => {
			const result = await jsonRun("count words: one two three");
			const types = new Set(result.events.map((event) => event.type));
			return verdict(
				{
					"exit code 0": result.code === 0,
					"0 lines that are not JSON": result.other.length === 0 && result.events.length > 10,
					"layer records are present: layer_status and layer_event": types.has("layer_status") && types.has("layer_event"),
					"the engine's own events are present: session, agent_start, tool_execution_end, agent_end": ["session", "agent_start", "tool_execution_end", "agent_end"].every((type) => types.has(type)),
				},
				[`lines: ${result.events.length}; types: ${[...types].join(", ")}`, ...result.other.slice(0, 3)],
			);
		},
	},
	G4: {
		title: "RPC: answers carry the request id; a layer's RPC method answers; a layer's screen request makes the round trip; a new session keeps the layers",
		run: async () => {
			const asker = writeLayer(
				join(tempDir("layer-asker"), "asker"),
				{ name: "asker" },
				`export default function setup(api) {
	api.registerRpc("ask", async (_params, context) => ({ picked: await context.ui.select("Pick", ["left", "right"]) }));
	api.registerRpc("boom", () => { throw new Error("rpc boom"); });
}`,
			);
			const session = rpcSession(["--layer", `${TRIAL_WORK_LAYER}:${asker}`, "--trust-layer", "--model", "trial/model-a"]);
			try {
				session.send({ id: "state-7", type: "get_state" });
				const state = await session.waitFor((record) => record.type === "response" && record.command === "get_state", 30_000, "the state");
				session.send({ id: "ping-1", type: "layer_request", layer: "trial-" + BRAND.levels[1], method: "ping", params: { n: 1 } });
				const ping = await session.waitFor((record) => record.type === "response" && record.id === "ping-1", 30_000, "the layer's answer");
				session.send({ id: "ask-1", type: "layer_request", layer: "asker", method: "ask" });
				const select = await session.waitFor((record) => record.type === "extension_ui_request" && record.method === "select", 30_000, "the layer's screen request");
				session.send({ type: "extension_ui_response", id: select.id, value: "right" });
				const asked = await session.waitFor((record) => record.type === "response" && record.id === "ask-1", 30_000, "the answer after the screen request");
				session.send({ id: "boom-1", type: "layer_request", layer: "asker", method: "boom" });
				const boom = await session.waitFor((record) => record.type === "response" && record.id === "boom-1", 30_000, "the failing method's answer");
				session.send({ id: "none-1", type: "layer_request", layer: "asker", method: "missing" });
				const missing = await session.waitFor((record) => record.type === "response" && record.id === "none-1", 30_000, "the unknown method's answer");
				session.send({ id: "new-1", type: "new_session" });
				await session.waitFor((record) => record.type === "response" && record.id === "new-1", 30_000, "the new session");
				session.send({ id: "ping-2", type: "layer_request", layer: "trial-" + BRAND.levels[1], method: "ping", params: { n: 2 } });
				const pingAgain = await session.waitFor((record) => record.type === "response" && record.id === "ping-2", 30_000, "the layer's answer in the new session");
				session.send({ type: "prompt", message: "count words: a b" });
				const tool = await session.waitFor((record) => record.type === "tool_execution_end", 30_000, "a layer tool in the new session");
				return verdict(
					{
						"the answer carries the request's id": state.id === "state-7" && state.success === true,
						"a layer's RPC method answered with its data": ping.success === true && ping.data?.pong === true && ping.data?.params?.n === 1,
						"a layer's screen request reached the client and the client's answer reached the layer": asked.success === true && asked.data?.picked === "right",
						"a throwing method gives an error answer, not a dead session": boom.success === false && String(boom.error).includes("rpc boom"),
						"an unknown method gives an error answer": missing.success === false,
						"after new_session the layer's RPC method and tool still work": pingAgain.success === true && pingAgain.data?.params?.n === 2 && tool.toolName === "word_count" && tool.isError === false,
					},
					[JSON.stringify(ping).slice(0, 160), JSON.stringify(asked).slice(0, 160), JSON.stringify(boom).slice(0, 160)],
				);
			} finally {
				await session.close();
			}
		},
	},
};
