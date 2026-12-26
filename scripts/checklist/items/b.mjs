// Section B: the layer contract, checked by running the engine with small layers written for each check.

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
	agentDir,
	BRAND,
	cleanEnv,
	engine,
	engineCommand,
	jsonLines,
	jsonRun,
	newHome,
	ROOT,
	rpcSession,
	run,
	tempDir,
	textOf,
	TRIAL_TOP_LAYER,
	TRIAL_WORK_LAYER,
	TRIAL_WORK_MANIFEST,
	verdict,
	vitest,
	writeLayer,
} from "../lib.mjs";

const node = process.execPath;
const git = (args) => run("git", args, { cwd: ROOT });

async function terminalRun(label, command, steps, env) {
	const folder = tempDir(label);
	const transcript = join(folder, "screen.txt");
	const stepsFile = join(folder, "steps.json");
	writeFileSync(stepsFile, JSON.stringify(steps));
	const result = await run("python3", [join(ROOT, "scripts/checklist/pty-run.py"), stepsFile, transcript, join(folder, "raw.bin"), "--", ...command], {
		cwd: env.HOME, env: cleanEnv({ ...env, TERM: "xterm-256color" }), timeoutMs: 120_000,
	});
	return { ...result, text: existsSync(transcript) ? readFileSync(transcript, "utf8") : "" };
}

/** A layer folder for one check, in a fresh temp folder. */
function layer(name, source, manifest = {}) {
	return writeLayer(join(tempDir(`layer-${name}`), name), { name, ...manifest }, source);
}

function codesOf(status) {
	return Object.fromEntries(status.map((row) => [row.name, row.code ?? row.state]));
}

function emitted(result, name) {
	return result.layerEvents.filter((event) => event.name === name).map((event) => event.data);
}

/** Source of a layer that walks everything reachable from what the engine hands it and reports what it found. */
const EVENT_SOURCE = readFileSync(join(ROOT, "packages/coding-agent/src/layers/events.ts"), "utf8");
const EVENT_NAMES = [...(/LAYER_EVENT_NAMES[^=]*= \[([\s\S]*?)\];/.exec(EVENT_SOURCE)?.[1] ?? "").matchAll(/"([a-z_]+)"/g)].map((match) => match[1]);
const WALKER = `
/** What can be reached from one value in one step: its class, what a collection holds, and every own or inherited member. */
function reachableFrom(value, found) {
	const next = [];
	if (typeof value.constructor === "function") next.push(value.constructor);
	if (value instanceof Map) value.forEach((item, key) => next.push(key, item));
	else if (value instanceof Set) value.forEach((item) => next.push(item));
	const isFunction = typeof value === "function";
	let holder = value;
	while (holder !== null && holder !== Object.prototype && holder !== Function.prototype) {
		for (const key of Reflect.ownKeys(holder)) {
			if (isFunction && key === "prototype") {
				// Inspect declared methods without invoking instance accessors on a bare prototype.
				for (const member of Reflect.ownKeys(value.prototype ?? {})) {
					const descriptor = Object.getOwnPropertyDescriptor(value.prototype, member);
					if (typeof descriptor.value === "function") { found.functions.add(String(member)); next.push(descriptor.value); }
				}
				continue;
			}
			// Function caller/arguments accessors throw by design; class prototypes remain reachable.
			if (isFunction && ["caller", "arguments"].includes(key)) continue;
			try {
				const member = value[key];
				if (typeof member === "function") found.functions.add(String(key));
				next.push(member);
			} catch {
				found.errors.add(String(key));
			}
		}
		holder = Object.getPrototypeOf(holder);
	}
	return next;
}
function walk(root, found) {
	const visited = new WeakSet();
	let frontier = [root];
	while (frontier.length > 0) {
		const following = [];
		for (const value of frontier) {
			const walkable = value !== null && (typeof value === "object" || typeof value === "function");
			if (!walkable || visited.has(value)) continue;
			visited.add(value);
			if (typeof value === "function") found.constructors.add(value.name);
			found.constructors.add(value.constructor?.name ?? "(none)");
			following.push(...reachableFrom(value, found));
		}
		frontier = following;
	}
}
export default function setup(api) {
	const found = { constructors: new Set(), functions: new Set(), errors: new Set() };
	const received = new Set();
	const report = () => ({ constructors: [...found.constructors].sort(), functions: [...found.functions].sort(), errors: [...found.errors], received: [...received] });
	walk(api, found);
	for (const name of ${JSON.stringify(EVENT_NAMES)}) api.on(name, (event, context) => { walk(event, found); walk(context, found); });
	api.settings.define({ type: "object", properties: {} }, {});
	walk(api.settings.get(), found);
	walk(api.settings.path(), found);
	api.registerTool({
		name: "walk_probe", description: "probe", parameters: { type: "object", properties: {}, additionalProperties: false },
		execute: async (...args) => { for (const value of args) walk(value, found); received.add("tool"); return { content: [{ type: "text", text: "walked" }] }; },
	});
	api.registerCommand("walk-command", { run: (...args) => { for (const value of args) walk(value, found); received.add("command"); } });
	api.registerRpc("walk", (...args) => { for (const value of args) walk(value, found); received.add("rpc"); return report(); });
	api.on("agent_end", (event, context) => {
		walk(event, found);
		walk(context, found);
		walk(context.session.messages(), found);
		walk(context.session.entries.list(), found);
		api.emit("walk", report());
	});
}
`;

/** Names that exist only on engine internals; a layer must not be able to reach any of them. */
const INTERNAL_CONSTRUCTORS = ["AgentSession", "ExtensionRunner", "SessionManager", "ModelRegistry", "ModelRuntime", "AuthStorage", "SettingsManager", "Agent"];
const INTERNAL_FUNCTIONS = ["registerMessageRenderer", "appendUsage", "exec", "registerMcpServer", "getApiKeyForProvider", "getProviderAuth", "getSessionDir", "buildSessionProjection"];
/** Function names on the layer objects that would hand out credentials. */
const CREDENTIAL_FUNCTION = /api.?key|credential|oauth|token|secret|password|getAuth/i;

/** The code a layer was refused with in a run's status rows; undefined when it is not refused. */
function refusedFor(run, name) {
	const row = run.status.find((entry) => entry.name === name);
	return row?.state === "refused" ? row.code : undefined;
}

export const B = {
	B1: {
		title: "one versioned entry; recorded surface equals the code; a change without a version bump fails",
		run: async () => {
			const check = await run(node, ["scripts/layer-api.mjs", "--check"]);
			const tests = await run(node, ["--test", "scripts/layer-api.test.mjs"]);
			const index = readFileSync(join(ROOT, "packages/coding-agent/src/layers/index.ts"), "utf8");
			return verdict(
				{
					"surface and document in sync (layer-api --check exits 0)": check.code === 0,
					// Tests may be added: at least the three of the rule, all of them passing.
					"version-bump rule proven by its tests (3 or more, all pass, 0 fail)": tests.code === 0 && Number(/^# tests (\d+)/m.exec(tests.stdout)?.[1] ?? /tests (\d+)/.exec(tests.stdout)?.[1]) >= 3 && /(?:^# |ℹ )pass (\d+)/m.exec(tests.stdout)?.[1] === (/(?:^# |ℹ )tests (\d+)/m.exec(tests.stdout)?.[1]) && /fail 0/.test(tests.stdout),
					"the entry exports ENGINE_API_VERSION": index.includes("ENGINE_API_VERSION"),
				},
				[check.stdout.trim(), check.stderr.trim()],
			);
		},
	},
	B2: {
		title: "nothing a layer receives leads to an engine-internal object",
		run: async () => {
			const result = await jsonRun('call tool walk_probe with {}', [layer("walker", WALKER)]);
			const [walk] = emitted(result, "walk");
			const probe = layer("walker-rpc", WALKER);
			const session = rpcSession(["--layer", `${TRIAL_WORK_LAYER}:${probe}`, "--trust-layer", "--model", "trial/model-a"]);
			let rpc;
			try {
				session.send({ id: "command", type: "prompt", message: "/walk-command probe" });
				await session.waitFor((record) => record.type === "response" && record.id === "command", 30_000, "the walker command");
				session.send({ id: "walk", type: "layer_request", layer: "walker-rpc", method: "walk", params: { probe: true } });
				rpc = await session.waitFor((record) => record.type === "response" && record.id === "walk", 30_000, "the walker RPC");
			} finally {
				await session.close();
			}
			const constructors = [...(walk?.constructors ?? []), ...(rpc?.data?.constructors ?? [])];
			const functions = [...(walk?.functions ?? []), ...(rpc?.data?.functions ?? [])];
			const badConstructors = constructors.filter((name) => INTERNAL_CONSTRUCTORS.includes(name));
			const badFunctions = functions.filter((name) => INTERNAL_FUNCTIONS.includes(name));
			const credentials = functions.filter((name) => CREDENTIAL_FUNCTION.test(name));
			return verdict(
				{
					"run exits 0 and the walk was reported": result.code === 0 && walk !== undefined,
					"the tool context was walked too": result.toolResults.some((message) => textOf(message) === "walked"),
					"all event handlers registered; command and RPC arguments walked": EVENT_NAMES.length >= 40 && rpc?.success === true && ["command", "rpc"].every((name) => rpc.data?.received?.includes(name)),
					"0 engine-internal constructors reachable": badConstructors.length === 0,
					"0 engine-internal functions reachable": badFunctions.length === 0,
					"0 credential-returning functions reachable": credentials.length === 0,
					"every reachable property inspected": walk?.errors?.length === 0 && rpc?.data?.errors?.length === 0,
				},
				[`constructors reached: ${constructors.join(", ")}`, `functions reached: ${functions.length}`, ...badConstructors, ...badFunctions, ...credentials],
			);
		},
	},
	B3: {
		title: "12 or more kinds of invalid manifest are each refused with their reason",
		run: async () => {
			const result = await vitest(["test/layers/manifest.test.ts"], "refuses a manifest with reason");
			return verdict({ "at least 12 cases passed": result.passed >= 12, "0 failed": result.failed === 0 && result.code === 0 }, [
				`passed ${result.passed}, failed ${result.failed}`,
			]);
		},
	},
	B4: {
		title: "a layer for another layer API is refused with its code; the engine still answers",
		run: async () => {
			const result = await jsonRun("hello", [layer("future", "export default function setup() {}", { engine: "^99.0.0" })]);
			return verdict(
				{
					"engine exits 0": result.code === 0,
					"refused with LAYER_ENGINE_API_MISMATCH": codesOf(result.status).future === "LAYER_ENGINE_API_MISMATCH",
					"the trial layer still mounted": codesOf(result.status)[TRIAL_WORK_MANIFEST.name] === "mounted",
					"the model answered": result.answers.some((message) => textOf(message).includes("echo: hello")),
				},
				[JSON.stringify(codesOf(result.status))],
			);
		},
	},
	B5: {
		title: "missing, wrong-version, cyclic and level-violating dependencies: each refused with its code, the rest works",
		run: async () => {
			const noop = "export default function setup() {}";
			const cases = {
				LAYER_DEPENDENCY_MISSING: [layer("needs-missing", noop, { level: 2, requires: { "not-there": "^1.0.0" } })],
				LAYER_DEPENDENCY_VERSION_MISMATCH: [layer("needs-newer", noop, { level: 2, requires: { [TRIAL_WORK_MANIFEST.name]: "^9.0.0" } })],
				LAYER_DEPENDENCY_CYCLE: [
					layer("ring-a", noop, { requires: { "ring-b": "^1.0.0" } }),
					layer("ring-b", noop, { requires: { "ring-a": "^1.0.0" } }),
				],
				LAYER_LEVEL_VIOLATION: [layer("same-level", noop, { requires: { [TRIAL_WORK_MANIFEST.name]: "^0.1.0" } })],
			};
			const conditions = {};
			const lines = [];
			for (const [code, layers] of Object.entries(cases)) {
				const result = await jsonRun("hello", layers);
				const codes = codesOf(result.status);
				const refused = Object.entries(codes).filter(([name]) => name !== TRIAL_WORK_MANIFEST.name);
				conditions[`${code}: every offending layer refused with it`] = refused.length === layers.length && refused.every(([, value]) => value === code);
				conditions[`${code}: engine exits 0, trial layer mounted, model answered`] =
					result.code === 0 && codes[TRIAL_WORK_MANIFEST.name] === "mounted" && result.answers.some((message) => textOf(message).includes("echo: hello"));
				lines.push(`${code}: ${JSON.stringify(codes)}`);
			}
			return verdict(conditions, lines);
		},
	},
	B6: {
		title: "one mount order for 200 shuffles of six layers",
		run: async () => {
			const result = await vitest(["test/layers/resolve.test.ts"], "200 shuffles");
			return verdict({ "the shuffle test passed": result.passed === 1 && result.failed === 0 && result.code === 0 }, [
				`passed ${result.passed}, failed ${result.failed}`,
			]);
		},
	},
	B7: {
		title: "a layer tool is called by the model; arguments that do not match the schema never reach it",
		run: async () => {
			const probe = layer(
				"probe-tool",
				`export default function setup(api) {
	api.registerTool({
		name: "probe_tool", description: "probe",
		parameters: { type: "object", properties: { n: { type: "number" } }, required: ["n"], additionalProperties: false },
		execute: async (args) => { api.emit("executed", args); return { content: [{ type: "text", text: "ran " + args.n }] }; },
	});
}`,
			);
			const good = await jsonRun('call tool probe_tool with {"n": 7}', [probe]);
			const bad = await jsonRun('call tool probe_tool with {"n": "seven"}', [probe]);
			return verdict(
				{
					"valid call: the tool ran once and its result is in the event output": emitted(good, "executed").length === 1 && good.toolResults.some((message) => textOf(message) === "ran 7" && message.isError === false),
					"invalid call: the tool function was not run": emitted(bad, "executed").length === 0,
					"invalid call: an error result went back to the model": bad.toolResults.some((message) => message.isError === true),
					"both runs exit 0": good.code === 0 && bad.code === 0,
				},
				[`invalid-call result: ${textOf(bad.toolResults[0]).slice(0, 200)}`],
			);
		},
	},
	B8: {
		title: "a layer command runs and the command list names its layer",
		run: async () => {
			const probe = layer(
				"probe-command",
				`export default function setup(api) {
	api.registerCommand("probe-cmd", { description: "Probe command", run: (args) => { api.emit("command_ran", { args }); } });
}`,
			);
			const session = rpcSession(["--layer", `${TRIAL_WORK_LAYER}:${probe}`, "--trust-layer", "--model", "trial/model-a"]);
			try {
				session.send({ id: "1", type: "get_commands" });
				const list = await session.waitFor((record) => record.type === "response" && record.command === "get_commands", 30_000, "the command list");
				const command = (list.data?.commands ?? []).find((entry) => entry.name === "probe-cmd");
				session.send({ id: "2", type: "prompt", message: "/probe-cmd with words" });
				const ran = await session.waitFor((record) => record.type === "layer_event" && record.name === "command_ran", 30_000, "the command to run");
				return verdict(
					{
						"the command is listed": command !== undefined,
						"its description names the layer": String(command?.description ?? "").includes("probe-command"),
						"the command ran with its arguments": ran.data?.args === "with words",
					},
					[JSON.stringify(command)],
				);
			} finally {
				await session.close();
			}
		},
	},
	B9: {
		title: "every documented event is delivered; lower levels are called first",
		run: async () => {
			const events = readFileSync(join(ROOT, "packages/coding-agent/src/layers/events.ts"), "utf8");
			const names = [...(/LAYER_EVENT_NAMES[^=]*= \[([\s\S]*?)\];/.exec(events)?.[1] ?? "").matchAll(/"([a-z_]+)"/g)].map((match) => match[1]);
			const document = readFileSync(join(ROOT, "docs/LAYER-API.md"), "utf8");
			const undocumented = names.filter((name) => !document.includes(`"${name}"`));
			const delivery = await vitest(["test/layers/host-events.test.ts"], "delivers");
			const order = (level) => `export default function setup(api) { api.on("agent_end", () => { api.emit("order", ${level}); }); }`;
			const result = await jsonRun("hello", [layer("zz-low", order(1)), layer("aa-high", order(2), { level: 2 })]);
			const sequence = emitted(result, "order");
			return verdict(
				{
					"the event list has at least 40 names": names.length >= 40,
					"every event name is in docs/LAYER-API.md": undocumented.length === 0,
					"one delivery test passed per event name": delivery.code === 0 && delivery.failed === 0 && delivery.passed >= names.length,
					"level 1 handler ran before level 2 handler": sequence.length === 2 && sequence[0] === 1 && sequence[1] === 2,
				},
				[`events: ${names.length}; delivery tests passed: ${delivery.passed}; order: ${JSON.stringify(sequence)}`, ...undocumented],
			);
		},
	},
	B10: {
		title: "a layer's provider is listed and answers; a bad registration changes nothing",
		run: async () => {
			const bad = layer(
				"bad-provider",
				`export default function setup(api) {
	let code = "none";
	try {
		api.registerProvider("half-registered", { kind: "scripted", models: [{ id: "same" }, { id: "same" }], respond: () => ({ kind: "message", text: "x" }) });
	} catch (error) { code = error.code; }
	api.on("agent_end", () => { api.emit("bad_provider", code); });
}`,
			);
			const list = await engine(["--list-models", "--layer", `${TRIAL_WORK_LAYER}:${bad}`, "--trust-layer"]);
			const result = await jsonRun("hello", [bad]);
			const listing = list.stdout + list.stderr;
			return verdict(
				{
					"the layer's provider and both models are listed": listing.includes("trial") && listing.includes("model-a") && listing.includes("model-b"),
					"the layer's model answered": result.answers.some((message) => message.provider === "trial" && message.model === "model-a"),
					"the bad registration was refused with LAYER_INVALID_REGISTRATION": emitted(result, "bad_provider")[0] === "LAYER_INVALID_REGISTRATION",
					"nothing of the bad provider is listed": !listing.includes("half-registered"),
				},
				[listing.trim().split("\n").slice(0, 6).join(" | ")],
			);
		},
	},
	B11: {
		title: "layer status and dialogs: RPC sends requests, a run without a screen answers at once",
		run: async () => {
			const screenLayer = layer("screen-ui", `export default function setup(api) {
	api.on("session_start", (_event, context) => {
		context.ui.setStatus("probe", "terminal status text");
		context.ui.setWidget("probe", ["terminal widget line"]);
	});
}`);
			const screen = await terminalRun("b11-screen", [...engineCommand(), "--layer", `${TRIAL_WORK_LAYER}:${screenLayer}`, "--trust-layer", "--model", "trial/model-a"], [
				{ wait: "terminal widget line", send: "hello screen\r", timeout: 40 },
				{ wait: "echo: hello screen", send: "\u0004", timeout: 40 },
			], { HOME: newHome("b11-screen"), PATH: process.env.PATH });
			const probe = layer(
				"probe-ui",
				`export default function setup(api) {
	api.on("agent_end", async (_event, context) => {
		context.ui.setStatus("probe", "status text");
		const choice = await context.ui.select("Pick one", ["a", "b"]);
		const sure = await context.ui.confirm("Sure?", "really");
		api.emit("ui", { hasUI: context.ui.hasUI, mode: context.mode, choice: choice ?? null, sure });
	});
}`,
			);
			const headless = await jsonRun("hello", [probe]);
			const [headlessUi] = emitted(headless, "ui");
			const session = rpcSession(["--layer", `${TRIAL_WORK_LAYER}:${probe}`, "--trust-layer", "--model", "trial/model-a"]);
			let rpcUi;
			let statusRequest;
			try {
				session.send({ id: "1", type: "prompt", message: "hello" });
				const select = await session.waitFor((record) => record.type === "extension_ui_request" && record.method === "select", 30_000, "the select request");
				statusRequest = session.records.find((record) => record.type === "extension_ui_request" && record.method === "setStatus" && String(record.statusKey).includes("probe-ui"));
				session.send({ type: "extension_ui_response", id: select.id, value: "b" });
				const confirm = await session.waitFor((record) => record.type === "extension_ui_request" && record.method === "confirm", 30_000, "the confirm request");
				session.send({ type: "extension_ui_response", id: confirm.id, confirmed: true });
				rpcUi = (await session.waitFor((record) => record.type === "layer_event" && record.name === "ui", 30_000, "the layer's report")).data;
			} finally {
				await session.close();
			}
			return verdict(
				{
					"without a screen: hasUI is false": headlessUi?.hasUI === false,
					"terminal: layer status and widget are visible": screen.code === 0 && screen.text.includes("terminal status text") && screen.text.includes("terminal widget line"),
					"without a screen: select gives nothing and confirm gives false": headlessUi?.choice === null && headlessUi?.sure === false,
					"RPC: the status went out as a request carrying the layer's name": statusRequest?.statusKey === "probe-ui:probe" && statusRequest?.statusText === "status text",
					"RPC: the answers of the client reached the layer": rpcUi?.choice === "b" && rpcUi?.sure === true && rpcUi?.hasUI === true,
				},
				[JSON.stringify(headlessUi), JSON.stringify(rpcUi), JSON.stringify(statusRequest), `terminal exit: ${screen.code}; status: ${screen.text.includes("terminal status text")}; widget: ${screen.text.includes("terminal widget line")}`],
			);
		},
	},
	B12: {
		title: "layer settings: stored per layer, invalid values refused without touching the file",
		run: async () => {
			const source = (label) => `export default function setup(api) {
	api.settings.define({ type: "object", properties: { size: { type: "number" } }, required: ["size"] }, { size: 1 });
	api.on("agent_end", () => {
		api.settings.set({ size: 5 });
		let code = "none";
		try { api.settings.set({ size: "big" }); } catch (error) { code = error.code; }
		api.emit("${label}", { path: api.settings.path(), value: api.settings.get(), code, arity: [api.settings.get.length, api.settings.set.length, api.settings.path.length] });
	});
}`;
			const home = newHome("b12");
			const result = await jsonRun("hello", [layer("settings-one", source("one")), layer("settings-two", source("two"))], { home });
			const [one] = emitted(result, "one");
			const [two] = emitted(result, "two");
			const expected = join(agentDir(home), "layer-data", "settings-one", "settings.json");
			const stored = existsSync(expected) ? readFileSync(expected, "utf8") : "";
			return verdict(
				{
					"the valid value is stored in the layer's own file": one?.path === expected && JSON.parse(stored || "{}").size === 5,
					"the invalid value was refused with LAYER_SETTINGS_INVALID": one?.code === "LAYER_SETTINGS_INVALID",
					"the file still holds the valid value": one?.value?.size === 5 && !stored.includes("big"),
					"each layer has its own file": two?.path !== one?.path && String(two?.path).includes("settings-two"),
					"no settings function takes a layer name (get, path take 0 arguments; set takes the patch only)": JSON.stringify(one?.arity) === "[0,1,0]",
				},
				[JSON.stringify(one), stored.trim()],
			);
		},
	},
	B13: {
		title: "layer records survive reopening, are readable on the branch, and are not sent to the model",
		run: async () => {
			const marker = "ENTRY_MARKER_7f3a91";
			const probe = layer(
				"probe-entries",
				`export default function setup(api) {
	const heard = [];
	api.registerProvider("listener", { kind: "scripted", models: [{ id: "m" }], respond: (request) => { heard.push(request.lastText); return { kind: "message", text: "listened" }; } });
	api.on("session_start", (_event, context) => { context.session.entries.append("note", { marker: "${marker}" }); });
	api.on("before_provider_request", (event) => { heard.push(JSON.stringify(event.payload ?? event)); });
	api.on("agent_end", (_event, context) => {
		api.emit("entries", { count: context.session.entries.list("note").length, others: context.session.entries.list("nothing").length, modelSaw: heard.join(" ").includes("${marker}"), messages: context.session.messages().length });
	});
}`,
			);
			const home = newHome("b13");
			const first = await jsonRun("first", [probe], { home, model: "listener/m" });
			const second = await jsonRun("second", [probe], { home, model: "listener/m", args: ["--continue"] });
			const sessions = join(agentDir(home), "sessions");
			const files = existsSync(sessions) ? readdirSync(sessions, { recursive: true }).filter((name) => String(name).endsWith(".jsonl")) : [];
			const onDisk = files.some((name) => readFileSync(join(sessions, String(name)), "utf8").includes(marker));
			const [one] = emitted(first, "entries");
			const [two] = emitted(second, "entries");
			return verdict(
				{
					"first run: 1 record of the layer": one?.count === 1,
					"after reopening: both records are readable (2)": two?.count === 2,
					"the session continued in one file": files.length === 1,
					"the record is in the session file": onDisk,
					"the model never received the record": one?.modelSaw === false && two?.modelSaw === false,
					"asking for another type gives none": one?.others === 0,
				},
				[JSON.stringify(one), JSON.stringify(two), `session files: ${files.length}`],
			);
		},
	},
	B14: {
		title: "one conflict rule for tools, commands, flags, shortcuts and providers (15 cases)",
		run: async () => {
			const table = await vitest(["test/layers/registry.test.ts"], "conflict rule");
			const first = layer("aa-first", `export default function setup(api) {
	api.registerTool({ name: "shared_tool", description: "first", parameters: { type: "object", properties: {} }, execute: async () => ({ content: [{ type: "text", text: "from first" }] }) });
}`);
			const claim = (label, options) => `export default function setup(api) {
	let code = "granted";
	api.registerTool({ name: "only_${label}", description: "own tool of ${label}", parameters: { type: "object", properties: {} }, execute: async () => ({ content: [{ type: "text", text: "own of ${label}" }] }) });
	try {
		api.registerTool({ name: "shared_tool", description: "${label}", parameters: { type: "object", properties: {} }, execute: async () => ({ content: [{ type: "text", text: "from ${label}" }] }) }${options});
	} catch (error) { code = error.code; }
	api.on("agent_end", () => { api.emit("${label}", code); });
}`;
			const sameLevel = await jsonRun("call tool shared_tool with {}", [first, layer("bb-same", claim("same", ""))]);
			// The refused layer also registered a tool of its own before the conflicting one: it must not exist afterwards.
			const leftover = await jsonRun("call tool only_same with {}", [first, layer("bb-same", claim("same", ""))]);
			const noOverride = await jsonRun("call tool shared_tool with {}", [first, layer("cc-upper", claim("upper", ""), { level: 2 })]);
			const override = await jsonRun("call tool shared_tool with {}", [first, layer("dd-upper", claim("override", ", { override: true }"), { level: 2 })]);
			return verdict(
				{
					"15 table cases passed (5 kinds x 3 situations)": table.code === 0 && table.failed === 0 && table.passed >= 15,
					// What a layer registers during setup is judged when setup has finished: on a conflict the whole layer is
					// refused with LAYER_CONFLICT (docs/LAYERS.md), so the losing layer is read from its status row.
					"same level: the later layer got LAYER_CONFLICT and the first tool answers": refusedFor(sameLevel, "bb-same") === "LAYER_CONFLICT" && emitted(sameLevel, "same").length === 0 && textOf(sameLevel.toolResults[0]) === "from first",
					"higher level without override: LAYER_CONFLICT, the first tool answers": refusedFor(noOverride, "cc-upper") === "LAYER_CONFLICT" && emitted(noOverride, "upper").length === 0 && textOf(noOverride.toolResults[0]) === "from first",
					// The layer that was set up first stays mounted, and nothing the refused layer registered is left: its
					// hook is never called (no record of it) and its second tool is unknown to the session.
					"the first layer stays mounted in both runs": [sameLevel, noOverride].every((run) => run.status.find((row) => row.name === "aa-first")?.state === "mounted"),
					"nothing of the refused layer is left (its hook is silent, its other tool does not exist)": emitted(sameLevel, "same").length === 0 && emitted(noOverride, "upper").length === 0 && leftover.toolResults.length === 1 && /not found|unknown|no such tool/i.test(textOf(leftover.toolResults[0])),
					"higher level with override: granted and its tool answers": emitted(override, "override")[0] === "granted" && textOf(override.toolResults[0]) === "from override",
					"the refusal is in the diagnostics": sameLevel.status.find((row) => row.name === "bb-same")?.diagnostics.some((entry) => entry.code === "LAYER_CONFLICT") === true,
				},
				[`table: passed ${table.passed}, failed ${table.failed}`, `same level status: ${JSON.stringify(sameLevel.status.find((row) => row.name === "bb-same"))}`.slice(0, 600), `upper status: ${JSON.stringify(noOverride.status.find((row) => row.name === "cc-upper"))}`.slice(0, 600), `call of the refused layer's own tool: ${textOf(leftover.toolResults[0]).slice(0, 200)}`],
			);
		},
	},
	B15: {
		title: "seven ways a layer can fail; the engine keeps working and exits 0 every time",
		run: async () => {
			const faults = {
				load: [`export default function setup() { throw new Error("load boom"); }`, "hello", "LAYER_LOAD_FAILED"],
				hook: [`export default function setup(api) { api.on("turn_start", () => { throw new Error("hook boom"); }); }`, "hello", "LAYER_HANDLER_FAILED"],
				tool: [
					`export default function setup(api) { api.registerTool({ name: "boom_tool", description: "x", parameters: { type: "object", properties: {} }, execute: async () => { throw new Error("tool boom"); } }); }`,
					"call tool boom_tool with {}",
					"LAYER_HANDLER_FAILED",
				],
				command: [`export default function setup(api) { api.registerCommand("boom-cmd", { run: () => { throw new Error("command boom"); } }); api.on("session_start", () => {}); }`, "/boom-cmd", "LAYER_HANDLER_FAILED"],
				rejection: [`export default function setup(api) { api.on("turn_start", () => { void Promise.reject(new Error("async boom")); }); }`, "hello", "LAYER_UNHANDLED_REJECTION"],
				timeout: [`export default function setup(api) { api.on("turn_start", () => new Promise(() => {})); }`, "hello", "LAYER_HANDLER_TIMEOUT"],
			};
			const conditions = {};
			const lines = [];
			for (const [kind, [source, prompt, code]] of Object.entries(faults)) {
				const home = newHome(`b15-${kind}`);
				// A short hook limit so the hook that never finishes is cut off quickly; the same limit for every case.
				const settingsDir = agentDir(home);
				await run("mkdir", ["-p", settingsDir]);
				const { writeFileSync } = await import("node:fs");
				writeFileSync(join(settingsDir, "engine.json"), JSON.stringify({ layers: { hookTimeoutMs: 1500 } }));
				const faulty = layer(`fault-${kind}`, source);
				const result = await jsonRun(prompt, [faulty], { home });
				// What happened to this layer: diagnostics under its name (a mounted layer), and the diagnostics of its own
				// status row (a refused layer is recorded under its folder, not under the name its manifest claims).
				const recorded = [
					...result.diagnostics.filter((entry) => entry.layer === `fault-${kind}`),
					...result.status.filter((row) => row.name === `fault-${kind}`).flatMap((row) => row.diagnostics),
				];
				const answered = kind === "command" ? emittedOk(result) : result.answers.length > 0;
				conditions[`${kind}: engine exits 0`] = result.code === 0;
				conditions[`${kind}: the engine still did its work`] = answered;
				conditions[`${kind}: ${code} recorded for the layer`] = recorded.some((entry) => entry.code === code);
				lines.push(`${kind}: exit ${result.code}, codes ${[...new Set(recorded.map((entry) => entry.code))].join(",")}`);
			}
			// A widget's draw function runs inside the terminal screen's repaint; without a terminal it is never called,
			// so this one is driven directly: the wrapper the layer's function gets must contain the throw.
			const render = await vitest(["test/layers/context.test.ts"], "draw function that throws");
			conditions["render: a throwing draw function gives a fallback line and is reported (1 test passed)"] = render.code === 0 && render.passed === 1 && render.failed === 0;
			lines.push(`render: unit test passed ${render.passed}, failed ${render.failed}`);
			return verdict(conditions, lines);
		},
	},
	B16: {
		title: "a layer that fails five times is quarantined once; other layers keep being called",
		run: async () => {
			// Events the model cannot shape: failures of hooks on these count toward quarantine (message and tool hooks
			// are recorded only, see docs/LAYERS.md).
			const events = ["before_agent_start", "agent_start", "turn_start", "turn_end", "agent_end"];
			const noisy = layer(
				"noisy",
				`export default function setup(api) {
	let calls = 0;
	for (const name of ${JSON.stringify(events)}) api.on(name, () => { calls++; api.emit("noisy_call", calls); throw new Error("always"); });
}`,
			);
			const quiet = layer("quiet", `export default function setup(api) { api.on("agent_end", () => { api.emit("quiet_end", true); }); }`);
			const result = await jsonRun("hello", [noisy, quiet]);
			const calls = emitted(result, "noisy_call");
			const quarantines = result.diagnostics.filter((entry) => entry.layer === "noisy" && entry.code === "LAYER_QUARANTINED");
			return verdict(
				{
					"engine exits 0 and the model answered": result.code === 0 && result.answers.length > 0,
					"the failing layer's hooks were called exactly 5 times": calls.length === 5,
					"LAYER_QUARANTINED recorded exactly once": quarantines.length === 1,
					"the other layer's later hook still ran": emitted(result, "quiet_end").length === 1,
				},
				[`calls: ${calls.length}; quarantine records: ${quarantines.length}`],
			);
		},
	},
	B17: {
		title: "two levels: the level 2 trial layer uses the API the level 1 trial layer published; nothing below it changed",
		run: async () => {
			const before = await git(["status", "--porcelain"]);
			const result = await jsonRun('call tool inbox_summary with {"message":"one two three"}', [TRIAL_TOP_LAYER]);
			const after = await git(["status", "--porcelain"]);
			const levels = Object.fromEntries(result.status.map((row) => [row.level, row.state]));
			return verdict(
				{
					"both layers mounted (levels 1 and 2)": levels[1] === "mounted" && levels[2] === "mounted",
					"the level 2 tool answered through the level 1 API": textOf(result.toolResults[0]).startsWith("3 words via work layer API"),
					"engine exits 0": result.code === 0,
					"the repository is unchanged by the run": before.stdout === after.stdout,
				},
				[textOf(result.toolResults[0]), `git status lines: ${after.stdout.split("\n").filter((line) => line !== "").length}`],
			);
		},
	},
	B18: {
		title: "a layer only gets the API of layers it declared; level 1 cannot get level 2's",
		run: async () => {
			const exposer = layer("upper-api", `export default function setup(api) { api.expose({ secret: 1 }); }`, { level: 2 });
			const undeclared = layer(
				"undeclared",
				`export default function setup(api) { let code = "got it"; try { api.use("${TRIAL_WORK_MANIFEST.name}"); } catch (error) { code = error.code; } api.on("agent_end", () => { api.emit("undeclared", code); }); }`,
				{ level: 2 },
			);
			const lower = layer(
				"lower-asks",
				`export default function setup(api) { let code = "got it"; try { api.use("upper-api"); } catch (error) { code = error.code; } api.on("agent_end", () => { api.emit("lower", code); }); }`,
			);
			const result = await jsonRun("hello", [exposer, undeclared, lower]);
			return verdict(
				{
					"level 2 without a declaration: LAYER_API_NOT_DECLARED": emitted(result, "undeclared")[0] === "LAYER_API_NOT_DECLARED",
					"level 1 asking for a level 2 API: LAYER_API_NOT_DECLARED": emitted(result, "lower")[0] === "LAYER_API_NOT_DECLARED",
					"engine exits 0": result.code === 0,
				},
				[JSON.stringify(codesOf(result.status))],
			);
		},
	},
	B19: {
		title: "status report and capability list are valid machine-readable output",
		run: async () => {
			const refusedLayer = layer("future", "export default function setup() {}", { engine: "^99.0.0" });
			const layers = await engine(["layers", "--json", "--layer", `${TRIAL_WORK_LAYER}:${TRIAL_TOP_LAYER}:${refusedLayer}`, "--trust-layer"]);
			const capabilities = await engine(["capabilities", "--json"]);
			const report = JSON.parse(layers.stdout);
			const list = JSON.parse(capabilities.stdout);
			const rowOk = (row) => typeof row.name === "string" && typeof row.source === "string" && ["ready", "refused"].includes(row.state) && (row.state === "ready" ? typeof row.version === "string" && Number.isInteger(row.level) && typeof row.levelName === "string" : typeof row.code === "string" && typeof row.message === "string");
			const live = await jsonRun("hello", [refusedLayer]);
			const liveOk = live.status.every((row) => ["mounted", "refused", "quarantined"].includes(row.state) && Array.isArray(row.diagnostics));
			return verdict(
				{
					"both commands exit 0": layers.code === 0 && capabilities.code === 0,
					"engine block names the engine, its version and the layer API version": report.engine?.name === BRAND.name && report.engine?.version === BRAND.version && /^\d+\.\d+\.\d+$/.test(report.engine?.apiVersion ?? ""),
					"every layer row has the documented fields": Array.isArray(report.layers) && report.layers.length === 3 && report.layers.every(rowOk),
					"the refused layer carries its code": report.layers.find((row) => row.name === "future")?.code === "LAYER_ENGINE_API_MISMATCH",
					"capabilities: at least 20 entries, each with a name and a semver version": list.capabilities.length >= 20 && list.capabilities.every((entry) => typeof entry.name === "string" && /^\d+\.\d+\.\d+$/.test(entry.version)),
					"a running session reports mounted, refused or quarantined with diagnostics": live.status.length === 2 && liveOk,
				},
				[JSON.stringify(report.layers.map((row) => [row.name, row.state, row.code ?? ""])), `capabilities: ${list.capabilities.length}`],
			);
		},
	},
	B20: {
		title: "a layer kept outside the repository mounts and its tool runs; the repository is untouched",
		run: async () => {
			const outside = join(tempDir("b20"), "copy");
			await run("cp", ["-R", TRIAL_WORK_LAYER, outside]);
			const head = (await git(["rev-parse", "HEAD"])).stdout.trim();
			const before = await git(["status", "--porcelain"]);
			const result = await engine(["--mode", "json", "-p", "--layer", outside, "--trust-layer", "--model", "trial/model-a", "count words: a b c d e"]);
			const after = await git(["status", "--porcelain"]);
			const diff = await git(["diff", "--stat", head]);
			return verdict(
				{
					"engine exits 0": result.code === 0,
					"the tool of the outside layer ran": /"toolName":"word_count"[^\n]*"text":"5"/.test(result.stdout),
					"the layer was loaded from outside the repository": result.stdout.includes(`"source":"${outside}`) || result.stdout.includes("/copy\""),
					"git status is the same before and after": before.stdout === after.stdout,
					"0 lines of difference against HEAD in a clean checkout (git status --porcelain is empty)": after.stdout.trim() === "" && diff.stdout.trim() === "",
				},
				[`git status lines: ${after.stdout.split("\n").filter((line) => line !== "").length}`, `HEAD ${head}`],
			);
		},
	},
	B21: {
		title: "a layer without a trust mark is refused; the flag or a stored mark lets it in",
		run: async () => {
			const home = newHome("b21");
			const args = ["--mode", "json", "-p", "--layer", TRIAL_WORK_LAYER];
			const statusOf = (stdout) => stdout.split("\n").filter((line) => line.startsWith('{"type":"layer_status"')).map((line) => JSON.parse(line).layers)[0] ?? [];
			const untrusted = await engine([...args, "hello"], { home });
			const flagged = await engine([...args, "--trust-layer", "--model", "trial/model-a", "hello"], { home });
			const trust = await engine(["layer", "trust", TRIAL_WORK_LAYER], { home });
			const stored = await engine([...args, "--model", "trial/model-a", "hello"], { home });
			const untrust = await engine(["layer", "untrust", TRIAL_WORK_LAYER], { home });
			const again = await engine([...args, "hello"], { home });
			return verdict(
				{
					"no mark: refused with LAYER_UNTRUSTED": codesOf(statusOf(untrusted.stdout))[TRIAL_WORK_MANIFEST.name] === "LAYER_UNTRUSTED",
					"with the flag: mounted": codesOf(statusOf(flagged.stdout))[TRIAL_WORK_MANIFEST.name] === "mounted",
					"with a stored mark: mounted without the flag": trust.code === 0 && codesOf(statusOf(stored.stdout))[TRIAL_WORK_MANIFEST.name] === "mounted",
					"after removing the mark: refused again": untrust.code === 0 && codesOf(statusOf(again.stdout))[TRIAL_WORK_MANIFEST.name] === "LAYER_UNTRUSTED",
				},
				[trust.stdout.trim(), untrust.stdout.trim()],
			);
		},
	},
	B22: {
		title: "a layer's product face: its own command, name, version and settings folder, with no engine change",
		run: async () => {
			const product = TRIAL_WORK_MANIFEST.product;
			const home = newHome("b22");
			const bin = join(tempDir("b22-bin"), "bin");
			const before = await git(["status", "--porcelain"]);
			const link = await engine(["layer", "link", TRIAL_WORK_LAYER, "--bin-dir", bin], { home });
			const launcher = join(bin, product.command);
			const env = { HOME: home, PATH: `${bin}:${process.env.PATH}` };
			const version = await run(product.command, ["--version"], { env: cleanEnv(env), cwd: home });
			const help = await run(product.command, ["--help"], { env: cleanEnv(env), cwd: home });
			const updateHelp = await run(product.command, ["update", "--help"], { env: cleanEnv(env), cwd: home });
			const helpCommands = [["install"], ["remove"], ["uninstall"], ["list"], ["config"], ["auth"], ...["login", "logout", "check", "print-api-key", "print-bearer-token"].map((command) => ["auth", command]), ["mcp"], ...["add", "remove", "list", "login", "logout"].map((command) => ["mcp", command]), ["layer"], ...["link", "trust", "untrust"].map((command) => ["layer", command]), ["layers"], ["capabilities"], ["rollback"], ["wake"], ["update", "--from"], ["--export"]];
			const commandHelp = [];
			for (const command of helpCommands) commandHelp.push(await run(product.command, [...command, "--help"], { env: cleanEnv(env), cwd: home }));
			const authHelp = commandHelp[5].stdout;
			const printedAuthPath = /Credentials are stored in (.+)\./.exec(authHelp)?.[1];
			const actualAuthPath = join(home, product.configDir, "agent", "auth.json");
			const login = await terminalRun("b22-auth", [product.command, "auth", "login", "openai", "--api-key"], [
				{ wait: "API key", send: "sec7-local-credential-marker\r", timeout: 40 },
			], env);
			const storedAuth = existsSync(actualAuthPath) ? JSON.parse(readFileSync(actualAuthPath, "utf8")) : {};
			const answer = await run(product.command, ["--mode", "json", "-p", "--model", "trial/model-a", "hello"], { env: cleanEnv(env), cwd: home });
			const after = await git(["status", "--porcelain"]);
			const which = await run("which", [product.command]);
			const productSessions = join(home, product.configDir, "agent", "sessions");
			const sessionFiles = existsSync(productSessions) ? readdirSync(productSessions, { recursive: true }).filter((name) => String(name).endsWith(".jsonl")) : [];
			const screen = await terminalRun("b22-screen", [product.command, "--model", "trial/model-a"], [
				{ wait: "model-a", send: "launcher screen marker\r", timeout: 40 },
				{ wait: "echo: launcher screen marker", send: "\u0004", timeout: 40 },
			], env);
			const resumeCommand = /To resume this session:\s*([^\r\n]+)/.exec(screen.text)?.[1]?.trim();
			const continued = resumeCommand ? await terminalRun("b22-resume", ["sh", "-c", resumeCommand], [
				{ wait: "echo: launcher screen marker", send: "\u0004", timeout: 40 },
			], env) : { code: 1, text: "" };
			const resumedCommand = /To resume this session:\s*([^\r\n]+)/.exec(continued.text)?.[1]?.trim();
			const statusRecord = jsonLines(answer.stdout).events.find((event) => event.type === "layer_status" && Array.isArray(event.layers));
			const systemText = answer.stdout.split("\n").find((line) => line.includes('"role":"system"')) ?? "";
			return verdict(
				{
					"one engine command made the launcher": link.code === 0 && existsSync(launcher),
					"help and update help use the product command and display name without the upstream program name": [help, updateHelp].every((result) => result.code === 0 && result.stdout.includes(`${product.command} update`) && result.stdout.includes(product.displayName) && !/(?<![A-Za-z.@\/-])[Pp]i(?![A-Za-z.\/-])/.test(result.stdout)),
					"the launcher's help and every subcommand help show no standalone upstream program name": [help, updateHelp, ...commandHelp].every((result) => !/(?<![A-Za-z.@\/-])[Pp]i(?![A-Za-z.\/-])/.test(result.stdout + result.stderr)),
					"auth help's credentials path is the file the launcher actually writes": printedAuthPath?.replace(/^~(?=\/)/, home) === actualAuthPath && login.code === 0 && storedAuth.openai?.key === "sec7-local-credential-marker",
					// The whole screen of the session, from start to exit: the product's name is shown and the engine's name is not.
					"terminal: the screen shows the product display name and never the engine's name": screen.code === 0 && screen.text.includes(product.displayName) && !screen.text.toLowerCase().includes(BRAND.name.toLowerCase()) && !screen.text.toLowerCase().includes(BRAND.displayName.toLowerCase()),
					"JSON output: the status record names the product (command, display name, version)": statusRecord?.product?.displayName === product.displayName && statusRecord?.product?.command === product.command && typeof statusRecord?.product?.version === "string" && version.stdout.includes(`${product.displayName} ${statusRecord.product.version} `),
					"the exact printed resume command continues the same session": resumeCommand !== undefined && continued.code === 0 && continued.text.includes("echo: launcher screen marker") && resumedCommand === resumeCommand,
					[`${product.command} --version prints the layer's name and version and the engine's`]: version.code === 0 && version.stdout.trim() === `${product.displayName} ${TRIAL_WORK_MANIFEST.version} (${BRAND.displayName} ${BRAND.version})`,
					"started through the launcher, the layer is mounted and the model answers": answer.code === 0 && answer.stdout.includes('"state":"mounted"') && answer.stdout.includes("echo: hello"),
					"the name shown to the model is the layer's display name": systemText.includes(`inside ${product.displayName},`),
					"the session is stored in the layer's settings folder": sessionFiles.length === 1,
					"the engine's own settings folder was not created": !existsSync(join(home, BRAND.configDir)),
					"the repository is unchanged": before.stdout === after.stdout,
					"the command is not on the global PATH": which.code !== 0,
				},
				[version.stdout.trim(), `launcher: ${launcher}`, `auth help path: ${printedAuthPath}; actual: ${actualAuthPath}; login exit: ${login.code}; stored providers: ${Object.keys(storedAuth)}`, `login transcript: ${login.text.replaceAll("sec7-local-credential-marker", "[local marker]").slice(0, 2000)}`, `which exit: ${which.code}`, `resume command: ${resumeCommand}; exit: ${continued.code}; resumed: ${resumedCommand}`, `JSON status record product: ${JSON.stringify(statusRecord?.product)}`, `screen lines naming the product or the engine: ${JSON.stringify(screen.text.split(/\r?\n/).filter((line) => line.toLowerCase().includes(product.displayName.toLowerCase()) || line.toLowerCase().includes(BRAND.name.toLowerCase())).slice(0, 8).map((line) => line.trim().slice(0, 120)))}`, answer.stderr.trim().slice(0, 300)],
			);
		},
	},
};

/** True when the run shows the engine handled the prompt (a command prompt produces no model answer). */
function emittedOk(result) {
	return result.events.some((event) => event.type === "session" || event.type === "layer_status");
}

export { createHash };
