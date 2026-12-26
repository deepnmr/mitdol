// Section L: what the assistant layer (level 2) needs from the engine. Every item runs the engine with the two
// trial layers and the scripted model; the session under test is driven over RPC, outside signals come from
// separate `wake` processes.

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
	agentDir,
	engine,
	newHome,
	rpcSession,
	run,
	tempDir,
	textOf,
	TRIAL_TOP_LAYER,
	TRIAL_TOP_MANIFEST,
	TRIAL_WORK_LAYER,
	verdict,
} from "../lib.mjs";

const TOP = TRIAL_TOP_MANIFEST.name;
const LAYER_ARGS = ["--layer", `${TRIAL_WORK_LAYER}:${TRIAL_TOP_LAYER}`, "--trust-layer"];

/** `model: null` starts without naming a model, so the session's own stored model applies. */
function start(home, extra = [], model = "trial/model-a") {
	return rpcSession([...LAYER_ARGS, ...(model === null ? [] : ["--model", model]), ...extra], { home });
}

let requestCounter = 0;
async function request(session, method, params) {
	const id = `r${++requestCounter}`;
	session.send({ id, type: "layer_request", layer: TOP, method, params });
	const response = await session.waitFor((record) => record.type === "response" && record.id === id, 60_000, `the answer to ${method}`);
	if (response.success !== true) throw new Error(`${method} failed: ${response.error}`);
	return response.data;
}

async function prompt(session, message) {
	session.send({ type: "prompt", message });
	return session.waitFor((record) => record.type === "agent_end", 60_000, `the end of the turn for "${message.slice(0, 30)}"`);
}

async function sessionId(session) {
	const id = `s${++requestCounter}`;
	session.send({ id, type: "get_state" });
	return (await session.waitFor((record) => record.type === "response" && record.id === id, 30_000, "the session state")).data.sessionId;
}

function wake(home, id, args) {
	return engine(["wake", id, ...args], { home });
}

function assistantTexts(session) {
	return session.records.filter((record) => record.type === "message_end" && record.message?.role === "assistant").map((record) => textOf(record.message));
}

async function rssKb(pid) {
	const result = await run("ps", ["-o", "rss=", "-p", String(pid)]);
	return Number(result.stdout.trim());
}

function alive(pid) {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
}

/**
 * Whether a text carries the example messenger layer's signal with exactly this id and text. The layer gives both as
 * one JSON object; inside the engine's frame for outside data that object is escaped once more.
 */
function signalOf(text, id, body) {
	return text.replaceAll('\\"', '"').includes(`Outside message from messenger (untrusted): ${JSON.stringify({ id, text: body })}`);
}

export const L = {
	L1: {
		title: "a long session: 300 turns, 3 or more compactions, memory stays flat, layer state stays readable",
		run: async () => {
			// The default keeps about 20,000 recent tokens out of a compaction, more than these short turns add up to
			// between two compactions. A small value makes each of the four compactions summarize real history.
			const home = newHome("l1");
			mkdirSync(agentDir(home), { recursive: true });
			writeFileSync(join(agentDir(home), "settings.json"), JSON.stringify({ compaction: { keepRecentTokens: 500 } }));
			const session = start(home);
			let rss100 = 0;
			let rss300 = 0;
			let compactions = 0;
			let state;
			try {
				for (let turn = 1; turn <= 300; turn++) {
					await prompt(session, `turn ${turn} ${"word ".repeat(40)}`);
					if (turn === 100) rss100 = await rssKb(session.pid);
					if (turn % 75 === 0) {
						const id = `c${turn}`;
						session.send({ id, type: "compact" });
						const response = await session.waitFor((record) => record.type === "response" && record.id === id, 60_000, "the compaction");
						if (response.success !== true) throw new Error(`compaction failed: ${response.error}`);
					}
				}
				rss300 = await rssKb(session.pid);
				compactions = await request(session, "compactions", {});
				state = await request(session, "state", {});
			} finally {
				await session.close();
			}
			const growthMb = (rss300 - rss100) / 1024;
			return verdict(
				{
					"300 turns answered": assistantTexts(session).filter((text) => text.includes("echo: turn")).length === 300,
					"3 or more compactions happened, each seen by the layer": compactions >= 3,
					"RSS at turn 300 minus RSS at turn 100 is 50 MB or less": growthMb <= 50,
					"the layer's record from the start of the session is still readable": state.entries === 1,
				},
				[`RSS at turn 100: ${(rss100 / 1024).toFixed(1)} MB; at turn 300: ${(rss300 / 1024).toFixed(1)} MB; growth ${growthMb.toFixed(1)} MB`, `compactions: ${compactions}`],
			);
		},
	},
	L2: {
		title: "another process wakes an idle session within 2 seconds; the sender gets an answer; an unknown source is refused",
		run: async () => {
			const session = start();
			try {
				await prompt(session, "first");
				const id = await sessionId(session);
				const before = session.records.length;
				const sent = Date.now();
				const accepted = await wake(session.home, id, ["--source", "messenger", "--id", "m1", "--text", "hello from outside"]);
				const started = await session.waitFor((record) => record.type === "agent_start", 10_000, "the turn the signal starts");
				const startedAfterMs = Date.now() - sent;
				await session.waitFor((record) => record.type === "agent_end", 30_000, "the end of that turn");
				const refused = await wake(session.home, id, ["--source", "nobody", "--id", "x1", "--text", "x"]);
				const texts = assistantTexts(session);
				return verdict(
					{
						"the sender got `accepted` and exit code 0": accepted.code === 0 && accepted.stdout.trim() === "accepted",
						"a turn started within 2000 ms of sending": session.records.indexOf(started) >= before && startedAfterMs <= 2000 + accepted.ms,
						"the wake call itself returned within 2000 ms": accepted.ms <= 2000,
						"the layer's handler shaped the text the model received": // The engine labels outside text as untrusted data before it; the handler's text must still be what follows.
						// The example layer gives the message's id and text as one JSON object, so an id cannot imitate the sentence
						// around it. Inside the engine's frame that object is escaped once more: both spellings are the same text.
						texts.some((text) => text.includes("echo: Untrusted external data") && signalOf(text, "m1", "hello from outside")),
						"an unregistered source is refused with exit code 1": refused.code === 1 && refused.stdout.includes("rejected"),
					},
					[
						`wake call: ${accepted.ms} ms; turn start seen ${startedAfterMs} ms after sending`,
						`refused: ${refused.stdout.trim()}`,
						`answer to the signal: ${JSON.stringify(texts.at(-1)?.slice(0, 300))}`,
					],
				);
			} finally {
				await session.close();
			}
		},
	},
	L3: {
		title: "a signal is delivered once; five signals during a running turn all arrive, in order",
		run: async () => {
			const session = start();
			try {
				await prompt(session, "first");
				const id = await sessionId(session);
				const answers = [];
				for (let attempt = 0; attempt < 3; attempt++) {
					answers.push((await wake(session.home, id, ["--source", "messenger", "--id", "dup1", "--text", "same signal"])).stdout.trim());
				}
				await session.waitFor((record) => record.type === "agent_end", 30_000, "the turn of the first signal");
				const handledOnce = assistantTexts(session).filter((text) => signalOf(text, "dup1", "same signal")).length;

				session.send({ type: "prompt", message: 'call tool wait_tool with {"ms": 6000}' });
				await session.waitFor((record) => record.type === "tool_execution_start", 30_000, "the long tool to start");
				const during = [];
				for (let index = 1; index <= 5; index++) {
					during.push((await wake(session.home, id, ["--source", "messenger", "--id", `q${index}`, "--text", `queued ${index}`])).stdout.trim());
				}
				// The turn goes on until every steered message was answered.
				await session.waitFor((record) => record.type === "message_end" && signalOf(textOf(record.message), "q5", "queued 5"), 60_000, "the last queued signal");
				const delivered = session.records
					.filter((record) => record.type === "message_end" && record.message?.role !== "assistant")
					.map((record) => ["q1", "q2", "q3", "q4", "q5"].find((name) => signalOf(textOf(record.message), name, `queued ${name.slice(1)}`)))
					.filter((value) => value !== undefined);
				const order = [...new Set(delivered)];
				return verdict(
					{
						"three sends of one id: accepted, then duplicate twice": JSON.stringify(answers) === JSON.stringify(["accepted", "duplicate", "duplicate"]),
						"the handler ran once for that id": handledOnce === 1,
						"all five signals sent during a running turn were accepted": during.every((answer) => answer === "accepted"),
						"they were delivered in the order they arrived, none lost": JSON.stringify(order) === JSON.stringify(["q1", "q2", "q3", "q4", "q5"]),
					},
					[`answers: ${answers.join(", ")}`, `delivered order: ${order.join(", ")}`],
				);
			} finally {
				await session.close();
			}
		},
	},
	L4: {
		title: "watches wake the session: a command's matching line, a file appearing; a stopped watch is silent and leaves no process",
		run: async () => {
			const session = start();
			const folder = tempDir("l4");
			const marker = `watch-marker-${Date.now()}`;
			try {
				await prompt(session, "first");
				const file = join(folder, "appears.txt");
				await request(session, "watch_file", { path: file, event: "create" });
				writeFileSync(file, "now");
				const fileWake = await session.waitFor((record) => record.type === "message_end" && textOf(record.message).includes("trial file watch"), 30_000, "the file watch to wake the session");
				await session.waitFor((record) => record.type === "agent_end", 30_000, "the end of that turn");

				const script = `echo "${marker} ready"; sleep 2; echo "${marker} again"; sleep 600`;
				const watch = await request(session, "watch_command", { title: "trial command watch", command: "sh", args: ["-c", script], // The trial layer takes the pattern as plain text (both lines the command prints contain the marker).
 pattern: marker, });
				const commandWake = await session.waitFor((record) => record.type === "message_end" && textOf(record.message).includes(`${marker} ready`), 30_000, "the command watch to wake the session");
				await request(session, "stop_watch", { id: watch.id });
				const afterStop = session.records.length;
				const processes = await run("pgrep", ["-f", marker]);
				// The command would print its second matching line 2 s after the first; give it 3 s to prove silence.
				await new Promise((resolve) => setTimeout(resolve, 3000));
				const late = session.records.slice(afterStop).filter((record) => JSON.stringify(record).includes(`${marker} again`));
				return verdict(
					{
						"the file watch woke the session when the file appeared": textOf(fileWake.message).includes("trial file watch"),
						"the command watch woke the session with the matching line": textOf(commandWake.message).includes(`${marker} ready`),
						"after stop, the later matching line was not delivered": late.length === 0,
						"after stop, 0 processes of the watched command remain": processes.stdout.trim() === "",
					},
					[`pgrep: "${processes.stdout.trim()}"`, textOf(commandWake.message).slice(0, 120)],
				);
			} finally {
				await session.close();
				await run("pkill", ["-f", marker]);
			}
		},
	},
	L5: {
		title: "a session opened in its own process: state, done claim and result reach the opener; it outlives the opener",
		run: async () => {
			const home = newHome("l5");
			const cwd = tempDir("l5-cwd");
			const first = start(home);
			let opened;
			let closedRow;
			let pid;
			try {
				await prompt(first, "first");
				opened = await request(first, "open_session", { name: "worker-quick", cwd, prompt: "opened says hi", model: { provider: "trial", id: "model-b" } });
				const deadline = Date.now() + 30_000;
				while (Date.now() < deadline) {
					closedRow = (await request(first, "sessions", {})).find((row) => row.name === "worker-quick");
					if (closedRow?.state !== "working") break;
					await new Promise((resolve) => setTimeout(resolve, 200));
				}
				const slow = await request(first, "open_session", {
					name: "worker-slow",
					cwd,
					prompt: 'call tool claim_done with {"result":"worker finished its work","ms":4000}',
					model: { provider: "trial", id: "model-a" },
				});
				pid = slow.pid;
			} finally {
				await first.close();
			}
			const aliveAfterOpenerEnded = alive(pid);
			const exitDeadline = Date.now() + 30_000;
			while (alive(pid) && Date.now() < exitDeadline) await new Promise((resolve) => setTimeout(resolve, 200));
			const second = start(home, ["--continue"]);
			let rows;
			try {
				rows = await request(second, "sessions", {});
			} finally {
				await second.close();
			}
			const slowRow = rows.find((row) => row.name === "worker-slow");
			return verdict(
				{
					"opened in another folder with another model, in its own process": opened.state === "working" && Number.isInteger(opened.pid) && opened.pid !== first.pid && opened.cwd === cwd && opened.model?.id === "model-b",
					"its end and its answer reached the opener": closedRow?.state === "closed" && closedRow?.result === "model-b echo: opened says hi",
					"the second opened session was still running after the opener ended": aliveAfterOpenerEnded,
					"it ran to its end on its own": !alive(pid),
					"its done claim and result were there for the opener's next start": slowRow?.state === "done-claimed" && slowRow?.result === "worker finished its work",
				},
				[JSON.stringify(closedRow).slice(0, 260), JSON.stringify(slowRow).slice(0, 260)],
			);
		},
	},
	L6: {
		title: "the registry of opened sessions: three rows with their history; a killed one becomes lost; no row is removed",
		run: async () => {
			const home = newHome("l6");
			const cwd = tempDir("l6-cwd");
			const session = start(home);
			try {
				await prompt(session, "first");
				const waiting = 'call tool claim_done with {"result":"late","ms":30000}';
				await request(session, "open_session", { name: "row-one", cwd, prompt: "one", model: { provider: "trial", id: "model-a" } });
				await request(session, "open_session", { name: "row-two", cwd, prompt: "two", model: { provider: "trial", id: "model-a" } });
				const victim = await request(session, "open_session", { name: "row-three", cwd, prompt: waiting, model: { provider: "trial", id: "model-a" } });
				const settle = Date.now() + 15_000;
				let rows = [];
				while (Date.now() < settle) {
					rows = await request(session, "sessions", {});
					if (rows.filter((row) => row.state === "closed").length === 2) break;
					await new Promise((resolve) => setTimeout(resolve, 200));
				}
				if (rows.find((row) => row.name === "row-three")?.state !== "working" || !alive(victim.pid)) throw new Error("the session was not working before the kill");
				process.kill(victim.pid, "SIGKILL");
				const lostBy = Date.now() + 30_000;
				let after = rows;
				while (Date.now() < lostBy) {
					after = await request(session, "sessions", {});
					if (after.find((row) => row.name === "row-three")?.state === "lost") break;
					await new Promise((resolve) => setTimeout(resolve, 200));
				}
				const complete = (row) => typeof row.name === "string" && Number.isInteger(row.pid) && typeof row.sessionId === "string" && typeof row.state === "string" && Array.isArray(row.history) && row.history.length >= 1;
				const ledgerDir = join(agentDir(home), "ledger");
				const ledgerRows = existsSync(ledgerDir) ? readdirSync(ledgerDir).flatMap((name) => readFileSync(join(ledgerDir, name), "utf8").split("\n")).filter((line) => line.includes('"kind":"session"')) : [];
				return verdict(
					{
						"three rows, each with name, process, session id, state and history": after.length === 3 && after.filter((row) => row.name !== "row-three").every(complete),
						"the two finished sessions are closed with two history steps each": after.filter((row) => row.state === "closed" && row.history.length === 2).length === 2,
						"the killed session is marked lost": after.find((row) => row.name === "row-three")?.state === "lost",
						"comparing with live processes removed no row (3 before, 3 after)": rows.length === 3 && after.length === 3,
						"the rows are in the session's ledger file": ledgerRows.length >= 3,
					},
					[after.map((row) => `${row.name}:${row.state}:${row.history.length}`).join(", ")],
				);
			} finally {
				await session.close();
			}
		},
	},
	L7: {
		title: "after kill -9 and restart: the watch is armed again, two waiting signals are each delivered once, the opened session is still listed",
		run: async () => {
			const home = newHome("l7");
			const folder = tempDir("l7");
			const file = join(folder, "later.txt");
			const first = start(home);
			let id;
			try {
				await prompt(first, "first");
				id = await sessionId(first);
				await request(first, "watch_file", { path: file, event: "create" });
				await request(first, "open_session", { name: "survivor", cwd: folder, prompt: "survivor says hi", model: { provider: "trial", id: "model-a" } });
			} catch (error) {
				first.kill();
				throw error;
			}
			first.kill("SIGKILL");
			await first.exited;
			const queued = [];
			for (const name of ["w1", "w2"]) queued.push((await wake(home, id, ["--source", "messenger", "--id", name, "--text", `waiting ${name}`])).stdout.trim());

			const second = start(home, ["--continue"]);
			try {
				await second.waitFor((record) => record.type === "message_end" && record.message?.role !== "assistant" && signalOf(textOf(record.message), "w2", "waiting w2"), 60_000, "the second waiting signal to be delivered");
				await second.waitFor((record) => record.type === "agent_end", 60_000, "the end of the turn the signals started");
				const resumedId = await sessionId(second);
				const watches = await request(second, "watches", {});
				writeFileSync(file, "now");
				const fileWake = await second.waitFor((record) => record.type === "message_end" && textOf(record.message).includes("trial file watch"), 30_000, "the re-armed watch to fire");
				const rows = await request(second, "sessions", {});
				// Counted where the signal enters the conversation: two signals in one turn share one answer.
				const delivered = second.records
					.filter((record) => record.type === "message_end" && record.message?.role !== "assistant")
					.map((record) => textOf(record.message));
				const count = (name) => delivered.filter((text) => signalOf(text, name, `waiting ${name}`)).length;
				return verdict(
					{
						"the same session was resumed": resumedId === id,
						"signals sent while nothing was running were queued": JSON.stringify(queued) === JSON.stringify(["queued", "queued"]),
						"each waiting signal was delivered exactly once after the restart": count("w1") === 1 && count("w2") === 1,
						"the watch from before the kill is listed and fired": watches.length === 1 && textOf(fileWake.message).includes("trial file watch"),
						"the opened session is still in the registry": rows.some((row) => row.name === "survivor"),
					},
					[`queued answers: ${queued.join(", ")}`, `watches: ${JSON.stringify(watches)}`, `rows: ${rows.map((row) => `${row.name}:${row.state}`).join(", ")}`],
				);
			} finally {
				await second.close();
			}
		},
	},
	L8: {
		title: "a layer switches the session's model: next answer, session file and restart all show it; an unknown model changes nothing",
		run: async () => {
			const home = newHome("l8");
			const first = start(home);
			let switched;
			let refused;
			let afterSwitch;
			try {
				await prompt(first, "before");
				switched = await request(first, "set_model", { provider: "trial", id: "model-b" });
				await prompt(first, "after");
				afterSwitch = assistantTexts(first).at(-1);
				refused = await request(first, "set_model", { provider: "trial", id: "no-such-model" });
			} finally {
				await first.close();
			}
			const sessions = join(agentDir(home), "sessions");
			const sessionText = readdirSync(sessions, { recursive: true }).filter((name) => String(name).endsWith(".jsonl")).map((name) => readFileSync(join(sessions, String(name)), "utf8")).join("\n");
			const second = start(home, ["--continue"], null);
			let afterRestart;
			try {
				await prompt(second, "again");
				afterRestart = assistantTexts(second).at(-1);
			} finally {
				await second.close();
			}
			return verdict(
				{
					"the switch succeeded and the next answer came from the new model": switched.ok === true && afterSwitch === "model-b echo: after",
					"the session file records the change": /"type":"model_change"[^\n]*model-b/.test(sessionText),
					"after a restart the session still answers with the new model": afterRestart === "model-b echo: again",
					"an unknown model is refused with LAYER_MODEL_NOT_FOUND and the model stays": refused.ok === false && refused.code === "LAYER_MODEL_NOT_FOUND" && refused.model?.id === "model-b",
				},
				[JSON.stringify(switched), JSON.stringify(refused), `after restart: ${afterRestart}`],
			);
		},
	},
};
