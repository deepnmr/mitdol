// Section D: sessions (save and restore, forced exit, compaction, forks) and section E: models.

import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
	agentDir,
	engine,
	jsonRun,
	newHome,
	rpcSession,
	tempDir,
	textOf,
	TRIAL_WORK_LAYER,
	verdict,
	vitest,
	writeLayer,
} from "../lib.mjs";

const TRIAL = ["--layer", TRIAL_WORK_LAYER, "--trust-layer", "--model", "trial/model-a"];

function sessionFiles(home) {
	const dir = join(agentDir(home), "sessions");
	return readdirSync(dir, { recursive: true })
		.filter((name) => String(name).endsWith(".jsonl"))
		.map((name) => join(dir, String(name)));
}

function sha(text) {
	return createHash("sha256").update(text).digest("hex");
}

async function prompt(session, message) {
	session.send({ type: "prompt", message });
	return session.waitFor((record) => record.type === "agent_end", 60_000, `the end of the turn for "${message}"`);
}

/** Role and text of every user and assistant message, as one hash. */
async function conversation(session, id) {
	session.send({ id, type: "get_messages" });
	const response = await session.waitFor((record) => record.type === "response" && record.id === id, 30_000, "the messages");
	const turns = response.data.messages
		.filter((message) => message.role === "user" || message.role === "assistant")
		.map((message) => `${message.role}:${textOf(message)}`);
	return { count: turns.length, hash: sha(turns.join("\n")) };
}

/** Engine settings for a model with a small context window, so a few turns cross the compaction limit. */
function smallWindowHome(label) {
	const home = newHome(label);
	mkdirSync(agentDir(home), { recursive: true });
	writeFileSync(
		join(agentDir(home), "settings.json"),
		JSON.stringify({ compaction: { enabled: true, reserveTokens: 1000, keepRecentTokens: 300 }, retry: { enabled: false } }),
	);
	return home;
}

function smallWindowLayer(summaryFails) {
	return writeLayer(
		join(tempDir("layer-small"), "small"),
		{ name: "small" },
		`export default function setup(api) {
	api.registerProvider("small", { kind: "scripted", models: [{ id: "tiny", contextWindow: 3000, maxTokens: 500 }], respond: (request) => {
		// The request that asks for a summary carries the whole earlier conversation: it is the long one.
		if (request.lastText.length > 4000 || /summar/i.test(request.lastText)) {
			return ${summaryFails} ? { kind: "error", message: "summary model down", status: 500 } : { kind: "message", text: "SUMMARY OF EARLIER TURNS" };
		}
		return { kind: "message", text: "ok " + request.lastText.slice(0, 20) };
	} });
	for (const name of ["session_before_compact", "session_compact", "session_compact_failed"]) api.on(name, (event) => { api.emit("seen", { name, reason: event.reason ?? null }); });
	api.on("session_start", (_event, context) => { context.session.entries.append("keep", { value: 1 }); });
	api.registerRpc("entries", () => api.context().session.entries.list("keep").length);
}`,
	);
}

/** Runs turns with long prompts until the layer saw a compaction end, then one more turn. */
async function compactionRun(summaryFails) {
	const home = smallWindowHome(summaryFails ? "d3-fail" : "d3-ok");
	const session = rpcSession(["--layer", `${TRIAL_WORK_LAYER}:${smallWindowLayer(summaryFails)}`, "--trust-layer", "--model", "small/tiny"], { home });
	const ended = summaryFails ? "session_compact_failed" : "session_compact";
	try {
		for (let turn = 1; turn <= 10; turn++) {
			await prompt(session, `turn ${turn} ${"lorem ipsum dolor ".repeat(60)}`);
			if (session.records.some((record) => record.type === "layer_event" && record.data?.name === ended)) break;
		}
		const seen = session.records.filter((record) => record.type === "layer_event" && record.name === "seen").map((record) => record.data);
		session.send({ type: "prompt", message: "still alive?" });
		const answer = await session.waitFor((record) => record.type === "message_end" && record.message?.role === "assistant" && textOf(record.message).startsWith("ok still alive"), 60_000, "an answer after the compaction");
		session.send({ id: "e", type: "layer_request", layer: "small", method: "entries" });
		const entries = (await session.waitFor((record) => record.type === "response" && record.id === "e", 30_000, "the layer's records")).data;
		return { seen, answered: textOf(answer.message), entries };
	} finally {
		await session.close();
	}
}

export const D = {
	D1: {
		title: "save and restore: after three turns and a restart the conversation is identical",
		run: async () => {
			const home = newHome("d1");
			const first = rpcSession(TRIAL, { home });
			let before;
			try {
				for (const message of ["one", "two", "three"]) await prompt(first, message);
				before = await conversation(first, "m1");
			} finally {
				await first.close();
			}
			const second = rpcSession([...TRIAL, "--continue"], { home });
			let after;
			try {
				after = await conversation(second, "m2");
			} finally {
				await second.close();
			}
			return verdict(
				{
					"six messages before the restart (three questions, three answers)": before.count === 6,
					"the same number after": after.count === before.count,
					"the same content (hash)": after.hash === before.hash,
					"one session file": sessionFiles(home).length === 1,
				},
				[`before ${before.count} ${before.hash.slice(0, 16)}; after ${after.count} ${after.hash.slice(0, 16)}`],
			);
		},
	},
	D2: {
		title: "kill -9 in the middle of a turn: the session file is intact and the session goes on",
		run: async () => {
			const home = newHome("d2");
			const first = rpcSession(TRIAL, { home });
			try {
				await prompt(first, "before the crash");
				first.send({ type: "prompt", message: 'call tool wait_tool with {"ms": 60000}' });
				await first.waitFor((record) => record.type === "tool_execution_start", 30_000, "the tool to start");
			} catch (error) {
				first.kill();
				throw error;
			}
			first.kill("SIGKILL");
			await first.exited;
			const [file] = sessionFiles(home);
			const raw = readFileSync(file, "utf8");
			const lines = raw.split("\n");
			const last = lines.at(-1);
			const complete = last === "" ? lines.slice(0, -1) : lines.slice(0, -1);
			const broken = complete.filter((line) => {
				try {
					JSON.parse(line);
					return false;
				} catch {
					return true;
				}
			});
			const second = rpcSession([...TRIAL, "--continue"], { home });
			let answer;
			let kept;
			try {
				kept = await conversation(second, "m");
				await prompt(second, "after the crash");
				answer = second.records.filter((record) => record.type === "message_end" && record.message?.role === "assistant").map((record) => textOf(record.message)).at(-1);
			} finally {
				await second.close();
			}
			return verdict(
				{
					"every complete line of the session file is JSON": broken.length === 0 && complete.length >= 3,
					"the turn finished before the kill is still there": kept.count >= 2,
					"the session answers the next question": answer === "model-a echo: after the crash",
					"still one session file": sessionFiles(home).length === 1,
				},
				[`lines: ${complete.length}; trailing fragment: ${last === "" ? "none" : `${last.length} characters`}; broken: ${broken.length}`],
			);
		},
	},
	D3: {
		title: "compaction at the limit: the layer gets one start and one success each time, or one failure when the summary fails; the session goes on",
		run: async () => {
			const ok = await compactionRun(false);
			const failed = await compactionRun(true);
			const count = (run, name) => run.seen.filter((entry) => entry.name === name).length;
			return verdict(
				{
					"success: compaction ran because the limit was crossed": ok.seen.length > 0 && ok.seen.every((entry) => entry.reason === "threshold"),
					"success: as many successes as starts, at least one, no failure": count(ok, "session_compact") >= 1 && count(ok, "session_compact") === count(ok, "session_before_compact") && count(ok, "session_compact_failed") === 0,
					"success: the session answers afterwards and the layer's record is readable": ok.answered.startsWith("ok still alive") && ok.entries === 1,
					"failure: as many failures as starts, at least one, no success": count(failed, "session_compact_failed") >= 1 && count(failed, "session_compact_failed") === count(failed, "session_before_compact") && count(failed, "session_compact") === 0,
					"failure: the session answers afterwards and the layer's record is readable": failed.answered.startsWith("ok still alive") && failed.entries === 1,
				},
				[`success run: ${ok.seen.map((entry) => entry.name).join(", ")}`, `failure run: ${failed.seen.map((entry) => entry.name).join(", ")}`],
			);
		},
	},
	D4: {
		title: "a fork makes a new file that names its parent and leaves the original untouched",
		run: async () => {
			const home = newHome("d4");
			const first = await jsonRun("original question", [], { home });
			const [original] = sessionFiles(home);
			const before = sha(readFileSync(original, "utf8"));
			const forked = await jsonRun("question in the fork", [], { home, args: ["--fork", original] });
			const files = sessionFiles(home);
			const created = files.find((file) => file !== original);
			const header = created === undefined ? {} : JSON.parse(readFileSync(created, "utf8").split("\n")[0]);
			return verdict(
				{
					"both runs exit 0": first.code === 0 && forked.code === 0,
					"a second session file exists": files.length === 2 && created !== undefined,
					"the original file is byte-identical": sha(readFileSync(original, "utf8")) === before,
					"the new file names the original as its parent": header.parentSession === original,
					"the fork carries the earlier turn and the new one": created !== undefined && readFileSync(created, "utf8").includes("original question") && readFileSync(created, "utf8").includes("question in the fork"),
				},
				[`header: ${JSON.stringify(header).slice(0, 200)}`, forked.stderr.trim().slice(0, 200)],
			);
		},
	},
};

/** Engine settings that name a fallback chain. */
function fallbackHome(label, models) {
	const home = newHome(label);
	mkdirSync(agentDir(home), { recursive: true });
	writeFileSync(join(agentDir(home), "engine.json"), JSON.stringify({ fallbackModels: models }));
	writeFileSync(join(agentDir(home), "settings.json"), JSON.stringify({ retry: { enabled: true, maxRetries: 0, baseDelayMs: 0 } }));
	return home;
}

/** A layer whose first model fails the way the prompt says and whose second model answers; it reports fallback events. */
function failingLayer() {
	return writeLayer(
		join(tempDir("layer-failing"), "failing"),
		{ name: "failing" },
		`export default function setup(api) {
	const failures = {
		"server": { kind: "error", message: "Internal Server Error", status: 500 },
		"limit": { kind: "error", message: "rate limit exceeded", status: 429 },
		"auth": { kind: "error", message: "invalid api key", status: 401 },
		"connection": { kind: "error", message: "fetch failed: connect ECONNREFUSED 127.0.0.1:9" },
		"overflow": { kind: "error", message: "prompt is too long: 250000 tokens > 200000 maximum" },
	};
	const respond = (name) => (request) => {
		const wanted = /^fail (\\w+)/.exec(request.lastText)?.[1];
		if (wanted !== undefined && (name === "first" || /everywhere/.test(request.lastText))) return failures[wanted];
		return { kind: "message", text: name + " answered: " + request.lastText };
	};
	api.registerProvider("chain-a", { kind: "scripted", models: [{ id: "first" }], respond: respond("first") });
	api.registerProvider("chain-b", { kind: "scripted", models: [{ id: "second" }], respond: respond("second") });
	api.registerProvider("chain-c", { kind: "scripted", models: [{ id: "third" }], respond: respond("third") });
	api.on("model_fallback", (event) => { api.emit("fallback_seen", event); });
}`,
	);
}

const CHAIN = [
	{ provider: "chain-b", id: "second" },
	{ provider: "chain-c", id: "third" },
];

async function chainRun(promptText, label) {
	const result = await jsonRun(promptText, [failingLayer()], { home: fallbackHome(label, CHAIN), model: "chain-a/first" });
	return {
		...result,
		fallbacks: result.events.filter((event) => event.type === "model_fallback"),
		seenByLayer: result.layerEvents.filter((event) => event.name === "fallback_seen").map((event) => event.data),
		lastAnswer: result.answers.at(-1),
	};
}

export const E = {
	E1: {
		title: "the model list works without a network",
		run: async () => {
			const list = await engine(["--list-models", "--layer", TRIAL_WORK_LAYER, "--trust-layer", "--offline"]);
			const text = list.stdout + list.stderr;
			return verdict({ "exit code 0": list.code === 0, "at least one model is listed": /model-a/.test(text) && /model-b/.test(text) }, [text.trim().split("\n").slice(0, 5).join(" | ")]);
		},
	},
	E2: {
		title: "fallback: server error, limit, authentication and connection failures each move the request to the next model, with a record",
		run: async () => {
			const reasons = { server: "server_error", limit: "rate_limit", auth: "auth", connection: "connection" };
			const conditions = {};
			const lines = [];
			for (const [kind, reason] of Object.entries(reasons)) {
				const result = await chainRun(`fail ${kind}`, `e2-${kind}`);
				const [record] = result.fallbacks;
				conditions[`${kind}: the next model answered`] = result.code === 0 && result.lastAnswer?.provider === "chain-b" && textOf(result.lastAnswer).startsWith("second answered");
				conditions[`${kind}: one record with from, to and reason ${reason}`] = result.fallbacks.length === 1 && record?.from?.id === "first" && record?.to?.id === "second" && record?.reason === reason;
				conditions[`${kind}: a layer received the event`] = result.seenByLayer.length === 1 && result.seenByLayer[0].reason === reason;
				lines.push(`${kind}: ${JSON.stringify(record ?? null).slice(0, 180)}`);
			}
			return verdict(conditions, lines);
		},
	},
	E3: {
		title: "no fallback for context overflow or a user abort; when every model fails the error lists the attempts in order",
		run: async () => {
			const overflow = await chainRun("fail overflow", "e3-overflow");
			const abort = await vitest(["test/layers/fallback.test.ts"], "does not switch on abort");
			const exhausted = await chainRun("fail server everywhere", "e3-all");
			const errorText = exhausted.answers.map((message) => message.errorMessage ?? "").join(" ") + exhausted.stderr;
			const order = ["chain-a/first", "chain-b/second", "chain-c/third"].map((name) => errorText.indexOf(name));
			return verdict(
				{
					"overflow: no model_fallback record": overflow.fallbacks.length === 0,
					"abort: the no-switch test passed": abort.code === 0 && abort.passed === 1 && abort.failed === 0,
					"all failed: two switches were recorded (first to second, second to third)": exhausted.fallbacks.length === 2 && exhausted.fallbacks[1]?.to?.id === "third",
					"all failed: the final error names all three models in the order tried": order.every((index) => index >= 0) && order[0] < order[1] && order[1] < order[2],
				},
				[`overflow records: ${overflow.fallbacks.length}`, `error: ${errorText.slice(0, 300)}`],
			);
		},
	},
	E4: {
		title: "every answer names the provider and model that produced it; without a fallback it is the requested one",
		run: async () => {
			const plain = await jsonRun("hello", []);
			const switched = await chainRun("fail server", "e4");
			const named = (message) => typeof message.provider === "string" && message.provider !== "" && typeof message.model === "string" && message.model !== "";
			const afterSwitch = await vitest(["test/layers/fallback.test.ts"], "emits and stores the actual responder");
			return verdict(
				{
					"no fallback: every answer names trial/model-a, the requested model": plain.answers.length > 0 && plain.answers.every((message) => message.provider === "trial" && message.model === "model-a"),
					"no fallback: 0 model_fallback records": plain.events.filter((event) => event.type === "model_fallback").length === 0,
					"after a fallback: the answer names the model that really answered": named(switched.lastAnswer) && switched.lastAnswer.provider === "chain-b" && switched.lastAnswer.model === "second",
					"the stored message and the next request (back on the selected model) are covered by the test": afterSwitch.code === 0 && afterSwitch.passed === 1 && afterSwitch.failed === 0,
				},
				[`plain: ${plain.answers.map((message) => `${message.provider}/${message.model}`).join(", ")}`, `switched: ${switched.lastAnswer?.provider}/${switched.lastAnswer?.model}`],
			);
		},
	},
};
