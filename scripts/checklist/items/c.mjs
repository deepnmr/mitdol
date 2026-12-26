// Section C: child sessions and background jobs. Each item pairs the feature's own tests (real sessions with a
// scripted model) with a run of the engine where a layer uses the feature.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { agentDir, CODING_AGENT, rpcSession, tempDir, TRIAL_WORK_LAYER, verdict, vitest, writeLayer } from "../lib.mjs";

/** A layer that exposes child sessions and jobs to an RPC client. */
const DRIVER = `export default function setup(api) {
	const jobs = new Map();
	api.registerRpc("spawn_child", async (params) => {
		const child = api.children.spawn({ prompt: params.prompt, title: params.title ?? "child" });
		const pieces = [];
		child.onOutput((text) => pieces.push(text));
		const result = await child.result();
		return { result, streamed: pieces.join(""), parentModel: api.context().session.model.current(), limit: api.children.limit() };
	});
	api.registerRpc("start_job", (params) => {
		const job = api.jobs.start({
			title: params.title,
			run: (signal) => new Promise((resolve, reject) => {
				if (params.never) { signal.addEventListener("abort", () => reject(new Error("aborted"))); return; }
				setTimeout(() => resolve(params.text), params.delayMs ?? 50);
			}),
		});
		jobs.set(job.id, job);
		return { id: job.id };
	});
	api.registerRpc("list_jobs", () => api.jobs.list());
}`;

function driverLayer() {
	return writeLayer(join(tempDir("layer-driver"), "driver"), { name: "driver" }, DRIVER);
}

function start(home) {
	// The working folder is remembered on the session, so a restart can use the same one (`--continue` looks
	// for the session of the folder it is started in).
	const cwd = tempDir("child-workspace");
	const session = rpcSession(["--layer", `${TRIAL_WORK_LAYER}:${driverLayer()}`, "--trust-layer", "--model", "trial/model-a"], { home, cwd });
	session.cwd = cwd;
	return session;
}

async function request(session, id, method, params) {
	session.send({ id, type: "layer_request", layer: "driver", method, params });
	const response = await session.waitFor((record) => record.type === "response" && record.id === id, 60_000, `the answer to ${method}`);
	if (response.success !== true) throw new Error(`${method} failed: ${response.error}`);
	return response.data;
}

export const C = {
	C1: {
		title: "child sessions: spawn, steer, subscribe, cancel, read the final state (six states)",
		run: async () => {
			const tests = await vitest(["test/layers/children.test.ts"], "spawns, streams|cancels queued and running");
			const session = start();
			let data;
			try {
				data = await request(session, "1", "spawn_child", { prompt: "child prompt" });
			} finally {
				await session.close();
			}
			const types = readFileSync(join(CODING_AGENT, "src/layers/api-types.ts"), "utf8");
			const states = /export type LayerRunState = ([^;]+);/.exec(types)?.[1] ?? "";
			return verdict(
				{
					"spawn, stream, subscribe, steer and cancel tests passed (2 tests)": tests.code === 0 && tests.passed === 2 && tests.failed === 0,
					"in a running engine a layer's child answered and ended as completed": data.result.state === "completed" && data.result.text === "model-a echo: child prompt",
					"the child's output was streamed to the subscriber": data.streamed.includes("echo: child prompt"),
					"the six states are declared": ["queued", "running", "completed", "failed", "cancelled", "interrupted"].every((state) => states.includes(`"${state}"`)),
				},
				[JSON.stringify(data).slice(0, 300), `states: ${states}`],
			);
		},
	},
	C2: {
		title: "a child does not change its parent; only the named parent tools reach it",
		run: async () => {
			const tests = await vitest(["test/layers/children.test.ts"], "passes only named tools and leaves parent");
			const worktreeTests = await vitest(["test/layers/sec5x-child-worktree.test.ts"]);
			const session = start();
			let data;
			try {
				data = await request(session, "1", "spawn_child", { prompt: "child prompt" });
			} finally {
				await session.close();
			}
			return verdict(
				{
					"the isolation test passed": tests.code === 0 && tests.passed === 1 && tests.failed === 0,
					"explicit worktree, instruction isolation, cwd refusals and relative permission tests passed (11 cases)": worktreeTests.code === 0 && worktreeTests.passed >= 11 && worktreeTests.failed === 0,
					"after a child ran, the parent's model is unchanged": data.parentModel?.provider === "trial" && data.parentModel?.id === "model-a",
				},
				[JSON.stringify(data.parentModel), `child worktree cases: passed ${worktreeTests.passed}, failed ${worktreeTests.failed}`],
			);
		},
	},
	C3: {
		title: "a finished job wakes the session: new turn when idle, steer when running, three at once all delivered",
		run: async () => {
			const tests = await vitest(["test/layers/jobs.test.ts"], "wakes an idle session|steers completion into an active run");
			const session = start();
			let woke;
			let jobId;
			let turnsBefore = 0;
			let turnsAfter = 0;
			const turnStarts = () => session.records.filter((record) => record.type === "agent_start").length;
			try {
				session.send({ id: "p", type: "prompt", message: "first" });
				await session.waitFor((record) => record.type === "agent_end", 30_000, "the first turn");
				turnsBefore = turnStarts();
				jobId = (await request(session, "1", "start_job", { title: "probe job", text: "job result text" })).id;
				woke = await session.waitFor(
					(record) => record.type === "message_end" && JSON.stringify(record.message).includes("job result text"),
					30_000,
					"the job message",
				);
				await session.waitFor((record) => record.type === "agent_end", 30_000, "the end of the turn the job started");
				turnsAfter = turnStarts();
			} finally {
				await session.close();
			}
			const text = JSON.stringify(woke.message);
			return verdict(
				{
					"idle-wake and mid-turn-steer tests passed (2 tests, the first delivers three jobs)": tests.code === 0 && tests.passed === 2 && tests.failed === 0,
					"in a running engine the idle session started exactly one new turn when the job finished": turnsBefore === 1 && turnsAfter === 2,
					"the message names the job and carries its result": text.includes(jobId) && text.includes("job result text"),
				},
				[text.slice(0, 300)],
			);
		},
	},
	C4: {
		title: "a result is delivered once; a cancelled job is never delivered",
		run: async () => {
			const tests = await vitest(["test/layers/jobs.test.ts"], "claims each once|cancels without delivery");
			return verdict({ "both tests passed": tests.code === 0 && tests.passed === 2 && tests.failed === 0 }, [`passed ${tests.passed}, failed ${tests.failed}`]);
		},
	},
	C5: {
		title: "the ledger survives kill -9: a running job is interrupted, a finished result is kept, the file is intact",
		run: async () => {
			const tests = await vitest(["test/layers/jobs.test.ts"], "replays a dead writer");
			const first = start();
			let finishedId;
			let runningId;
			try {
				first.send({ id: "p", type: "prompt", message: "first" });
				await first.waitFor((record) => record.type === "agent_end", 30_000, "the first turn");
				finishedId = (await request(first, "1", "start_job", { title: "finishes", text: "kept result" })).id;
				await first.waitFor((record) => record.type === "agent_end", 30_000, "the turn the finished job started");
				runningId = (await request(first, "2", "start_job", { title: "never ends", never: true })).id;
			} catch (error) {
				first.kill();
				throw error;
			}
			first.kill("SIGKILL");
			await first.exited;
			const ledgerDir = join(agentDir(first.home), "ledger");
			const ledgerFiles = existsSync(ledgerDir) ? readdirSync(ledgerDir) : [];
			const lines = ledgerFiles.flatMap((name) => readFileSync(join(ledgerDir, name), "utf8").split("\n").filter((line) => line !== ""));
			const unparsable = lines.filter((line) => { try { JSON.parse(line); return false; } catch { return true; } });
			const second = rpcSession(["--layer", `${TRIAL_WORK_LAYER}:${driverLayer()}`, "--trust-layer", "--model", "trial/model-a", "--continue"], { home: first.home, cwd: first.cwd });
			let jobs;
			try {
				jobs = await request(second, "1", "list_jobs", {});
			} finally {
				await second.close();
			}
			const byId = Object.fromEntries(jobs.map((job) => [job.id, job]));
			return verdict(
				{
					"the replay test passed": tests.code === 0 && tests.passed === 1 && tests.failed === 0,
					"one ledger file, every line parses": ledgerFiles.length === 1 && lines.length > 0 && unparsable.length === 0,
					"after restart the job that was running is interrupted": byId[runningId]?.state === "interrupted",
					"the finished job's result is still there": byId[finishedId]?.state === "completed" && byId[finishedId]?.text === "kept result",
				},
				[JSON.stringify(jobs).slice(0, 400), `ledger lines: ${lines.length}`],
			);
		},
	},
	C6: {
		title: "with a limit of 2, six children never run more than 2 at once",
		run: async () => {
			const tests = await vitest(["test/layers/children.test.ts"], "measured concurrency maximum of two");
			return verdict({ "the measured-maximum test passed": tests.code === 0 && tests.passed === 1 && tests.failed === 0 }, [`passed ${tests.passed}, failed ${tests.failed}`]);
		},
	},
	C7: {
		title: "a child's question goes to the parent's screen, ends at once without one, and closes when the child is cancelled",
		run: async () => {
			const tests = await vitest(["test/layers/children.test.ts"], "forwards all child dialogs|closes a forwarded dialog");
			return verdict({ "three tests passed (with a screen, without, closed on cancel)": tests.code === 0 && tests.passed === 3 && tests.failed === 0 }, [`passed ${tests.passed}, failed ${tests.failed}`]);
		},
	},
};
