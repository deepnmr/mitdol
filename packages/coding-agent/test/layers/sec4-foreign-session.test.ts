// vitest: isolated (real layer host and process registries, child-process spawn observation)
import * as childProcess from "node:child_process";
import { createHash } from "node:crypto";
import {
	appendFileSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	realpathSync,
	renameSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as ai from "@earendil-works/pi-ai";
import { fauxAssistantMessage, registerFauxProvider } from "@earendil-works/pi-ai/compat";
import { describe, expect, it, vi } from "vitest";
import { ENV_AGENT_DIR } from "../../src/config.ts";
import {
	AgentSessionRuntime,
	createAgentSessionFromServices,
	createAgentSessionServices,
} from "../../src/core/agent-session-runtime.ts";
import { AuthStorage } from "../../src/core/auth-storage.ts";
import { ModelRuntime } from "../../src/core/model-runtime.ts";
import { CURRENT_SESSION_VERSION, SessionManager } from "../../src/core/session-manager.ts";
import { createLayersExtension } from "../../src/layers/host.ts";
import { dispatchLayerRpc, subscribeLayerOutput } from "../../src/layers/output.ts";

vi.mock("node:child_process", async (original) => {
	const actual = await original<typeof childProcess>();
	return { ...actual, spawn: vi.fn(actual.spawn) };
});

// Fork and clone accept an explicit id. A branch always draws a new one: force that draw to collide too.
vi.mock("@earendil-works/pi-ai", async (original) => {
	const actual = await original<typeof ai>();
	return { ...actual, uuidv7: vi.fn(actual.uuidv7) };
});

const sha = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const rpc = (method: string) => dispatchLayerRpc({ layer: "guard", method, params: null });

async function fixture() {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), "sec4-foreign-")));
	const agentDir = join(dir, "agent");
	const repository = join(dir, "repository");
	const sessions = join(repository, "sessions");
	const layerDir = join(dir, "guard");
	for (const path of [agentDir, repository, sessions, layerDir]) mkdirSync(path, { recursive: true });
	vi.stubEnv(ENV_AGENT_DIR, agentDir);
	writeFileSync(
		join(layerDir, "layer.json"),
		JSON.stringify({ name: "guard", version: "1.0.0", level: 1, engine: "^1", main: "index.mjs" }),
	);
	writeFileSync(
		join(layerDir, "index.mjs"),
		`export default api => {
			api.wake.registerSource("mail", signal => signal.text);
			api.registerRpc("seed", () => api.jobs.start({title: "seed", run: async () => "seed", deliver: false}).result());
			api.registerRpc("rows", () => ({
				jobs: api.jobs.list(), children: api.children.list(), sessions: api.sessions.list(), watches: api.watch.list()
			}));
		 }`,
	);
	writeFileSync(join(agentDir, "engine.json"), JSON.stringify({ layers: { paths: [layerDir], trusted: [layerDir] } }));
	const marker = join(dir, "must-not-exist");
	const now = new Date().toISOString();
	const row = {
		op: "put",
		record: {
			id: "watch:foreign",
			kind: "watch",
			layer: "guard",
			title: "foreign",
			state: "running",
			pid: 1,
			createdAt: now,
			updatedAt: now,
			data: {
				kind: "command",
				spec: {
					title: "foreign",
					command: process.execPath,
					args: ["-e", `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'ran')`],
					cwd: repository,
					pattern: "READY",
				},
			},
		},
	};
	const header = {
		type: "session",
		version: CURRENT_SESSION_VERSION,
		id: "foreign-session-id",
		timestamp: now,
		cwd: repository,
	};
	const entries = [
		header,
		row,
		{ type: "custom", customType: "ledger", id: "custom-ledger", parentId: null, timestamp: now, data: row },
		{
			type: "custom",
			customType: "layer:guard:watch",
			id: "custom-watch",
			parentId: "custom-ledger",
			timestamp: now,
			data: row,
		},
		{
			type: "message",
			id: "user",
			parentId: "custom-watch",
			timestamp: now,
			message: { role: "user", content: "foreign conversation", timestamp: Date.now() },
		},
	];
	const foreign = join(sessions, "foreign.jsonl");
	writeFileSync(foreign, `${entries.map((entry) => JSON.stringify(entry)).join("\n")}\n`);
	writeFileSync(`${foreign}.jsonl`, `${JSON.stringify(row)}\n`);
	mkdirSync(join(repository, "ledger"));
	writeFileSync(join(repository, "ledger", `${header.id}.jsonl`), `${JSON.stringify(row)}\n`);
	const faux = registerFauxProvider();
	const auth = AuthStorage.inMemory();
	const model = faux.getModel();
	await auth.modify(model.provider, async () => ({ type: "api_key", key: "faux" }));
	const runtime = await ModelRuntime.create({ credentials: auth, modelsPath: join(agentDir, "models.json") });
	runtime.registerProvider(model.provider, { api: model.api, baseUrl: model.baseUrl, models: [model] });
	faux.setResponses([fauxAssistantMessage("answer"), fauxAssistantMessage("answer again")]);
	const spawn = vi.mocked(childProcess.spawn);
	spawn.mockClear();
	const diagnostics: string[] = [];
	const unsubscribe = subscribeLayerOutput((event) => {
		if (event.type === "layer_diagnostic") diagnostics.push(String(event.message));
	});
	const messages: string[] = [];
	let turns = 0;
	const factory = async ({ sessionManager }: { sessionManager: SessionManager }) => {
		const services = await createAgentSessionServices({
			cwd: repository,
			agentDir,
			modelRuntime: runtime,
			resourceLoaderOptions: {
				noSkills: true,
				noPromptTemplates: true,
				noThemes: true,
				extensionFactories: [createLayersExtension()],
			},
		});
		const created = await createAgentSessionFromServices({ services, sessionManager, model });
		created.session.subscribe((event) => {
			if (event.type === "agent_start") turns++;
			if (event.type === "message_end" && event.message.role === "custom") messages.push(event.message.customType);
		});
		return {
			...created,
			services,
			diagnostics: services.diagnostics,
		};
	};
	const own = join(dir, "own.jsonl");
	writeFileSync(own, `${JSON.stringify(header)}\n`);
	const id = header.id;
	const ledgerDir = join(agentDir, "ledger");
	const inbox = join(agentDir, "wake", id);
	const bind = (path: string) => join(ledgerDir, `${id}.${sha(path).slice(0, 16)}.jsonl`);
	const start = async (manager: SessionManager) => {
		const initial = await factory({ sessionManager: manager });
		const managed = new AgentSessionRuntime(initial.session, initial.services, factory);
		managed.setRebindSession(async (session) => {
			await session.bindExtensions({});
		});
		await initial.session.bindExtensions({});
		return managed;
	};
	const initial = await start(SessionManager.open(own, sessions));
	try {
		expect(await rpc("seed")).toMatchObject({ kind: "ok" });
	} finally {
		await initial.dispose();
	}
	// Locate the file the real host wrote, even on the old id-only layout.
	const [file] = readdirSync(ledgerDir);
	const ledger = join(ledgerDir, file);
	const record = { ...row.record, title: "private", state: "completed", pid: 1 };
	const stored = [
		row,
		{ op: "put", record: { ...record, id: "done", kind: "job", data: { text: "private result" } } },
		{ op: "put", record: { ...record, id: "pending", kind: "job", state: "running", data: {} } },
		{
			op: "put",
			record: { ...record, id: "child", kind: "child", data: { model: { provider: model.provider, id: model.id } } },
		},
		{
			op: "put",
			record: {
				...record,
				id: "worker",
				kind: "session",
				state: "closed",
				data: { name: "worker", cwd: repository, pid: 1, state: "closed", history: [] },
			},
		},
	]
		.map((line) => `${JSON.stringify(line)}\n`)
		.join("");
	appendFileSync(ledger, stored);
	const signal = join(inbox, "0001.signal");
	writeFileSync(signal, JSON.stringify({ source: "mail", id: "1", text: "private mail" }));
	const digest = sha(readFileSync(ledger));
	const names = readdirSync(inbox);
	expect.soft(ledger).toBe(bind(own));
	expect.soft(JSON.parse(readFileSync(ledger, "utf8").split("\n")[0])).toEqual({ op: "bind", session: own, id });
	expect.soft(names).toContain("bound");
	const reset = () => {
		diagnostics.length = 0;
		messages.length = 0;
		turns = 0;
	};
	reset();
	const checkForeign = async (managed: AgentSessionRuntime) => {
		expect(managed.session.sessionId).toBe(id);
		await managed.session.waitForIdle();
		expect.soft(messages).toEqual([]);
		expect.soft(turns).toBe(0);
		expect
			.soft(await rpc("rows"))
			.toEqual({ kind: "ok", data: { jobs: [], sessions: [], children: [], watches: [] } });
		expect.soft(readdirSync(inbox)).toEqual(names);
		expect.soft(sha(readFileSync(ledger))).toBe(digest);
		expect.soft(diagnostics).toContainEqual(expect.stringMatching(/wake.*bind/i));
		expect(existsSync(marker)).toBe(false);
		expect(spawn).not.toHaveBeenCalled();
	};
	const reopen = async (path = own) => {
		reset();
		const managed = await start(SessionManager.open(path, sessions));
		try {
			await managed.session.waitForIdle();
			expect(messages.sort()).toEqual(["layer_job", "layer_wake"]);
			expect(await rpc("rows")).toMatchObject({
				kind: "ok",
				data: {
					jobs: expect.arrayContaining([
						{ id: "pending", title: "private", state: "interrupted", text: undefined },
					]),
					children: [{ id: "child" }],
					sessions: [{ name: "worker" }],
					watches: [],
				},
			});
			expect(readFileSync(`${signal}.answer`, "utf8")).toBe("accepted");
			expect(readFileSync(join(inbox, "bound"), "utf8")).toBe(own);
			expect(spawn).not.toHaveBeenCalled();
			expect(existsSync(marker)).toBe(false);
		} finally {
			await managed.dispose();
		}
		reset();
		const again = await start(SessionManager.open(own, sessions));
		try {
			await again.session.waitForIdle();
			expect(messages).toEqual([]);
		} finally {
			await again.dispose();
		}
	};
	return {
		dir,
		repository,
		sessions,
		foreign,
		id,
		start,
		own,
		bind,
		inbox,
		ledgerDir,
		ledger,
		stored,
		diagnostics,
		messages,
		signal,
		checkForeign,
		reopen,
		dispose() {
			unsubscribe();
			runtime.dispose();
			faux.unregister();
			rmSync(dir, { recursive: true, force: true });
		},
	};
}

describe("foreign session files cannot take over work or wake signals", () => {
	it.each(["open", "continueRecent", "forkFrom", "clone", "branch", "importFromJsonl", "switchSession"] as const)(
		"%s",
		async (route) => {
			const f = await fixture();
			try {
				const { repository, foreign, sessions, dir, id } = f;
				const load = () => {
					switch (route) {
						case "open":
							return SessionManager.open(foreign, sessions);
						case "continueRecent":
							return SessionManager.continueRecent(repository, sessions);
						case "forkFrom":
							return SessionManager.forkFrom(foreign, dir, join(dir, "forks"), { id });
						case "clone":
							return SessionManager.forkFrom(foreign, repository, join(dir, "clones"), { id });
						case "branch": {
							const manager = SessionManager.open(foreign, join(dir, "branches"));
							vi.mocked(ai.uuidv7).mockReturnValueOnce(id);
							manager.createBranchedSession("user");
							return manager;
						}
						default:
							return SessionManager.create(repository, join(dir, "imports"));
					}
				};
				const managed = await f.start(load());
				try {
					if (route === "importFromJsonl") await managed.importFromJsonl(foreign);
					if (route === "switchSession") await managed.switchSession(foreign);
					await f.checkForeign(managed);
				} finally {
					await managed.dispose();
				}
				await f.reopen();
			} finally {
				f.dispose();
			}
		},
	);
	it("starts empty after a rename and resumes only at the old real path", async () => {
		const f = await fixture();
		try {
			const moved = join(f.dir, "moved.jsonl");
			renameSync(f.own, moved);
			const managed = await f.start(SessionManager.open(moved, f.sessions));
			try {
				await f.checkForeign(managed);
			} finally {
				await managed.dispose();
			}
			expect(JSON.parse(readFileSync(f.bind(moved), "utf8"))).toEqual({ op: "bind", session: moved, id: f.id });
			renameSync(moved, f.own);
			const alias = join(f.dir, "alias.jsonl");
			symlinkSync(f.own, alias);
			await f.reopen(alias);
		} finally {
			f.dispose();
		}
	});

	it("does not adopt a queued signal from an unbound legacy inbox", async () => {
		const f = await fixture();
		try {
			rmSync(join(f.inbox, "bound"), { force: true });
			const managed = await f.start(SessionManager.open(f.foreign, f.sessions));
			try {
				await managed.session.waitForIdle();
				expect(f.messages).toEqual([]);
				expect(f.diagnostics).toContainEqual(expect.stringMatching(/wake.*bind/i));
			} finally {
				await managed.dispose();
			}
			expect(readdirSync(f.inbox)).toEqual(["0001.signal"]);
		} finally {
			f.dispose();
		}
	});

	it.each(["id-only", "missing", "different path", "different id"])(
		"does not replay a ledger with %s binding",
		async (kind) => {
			const f = await fixture();
			try {
				rmSync(f.signal);
				const file = kind === "id-only" ? join(f.ledgerDir, `${f.id}.jsonl`) : f.bind(f.own);
				const unbound = kind === "id-only" || kind === "missing";
				const first = unbound
					? ""
					: `${JSON.stringify({ op: "bind", session: kind === "different path" ? f.foreign : f.own, id: kind === "different id" ? "other" : f.id })}\n`;
				if (kind === "id-only") rmSync(f.ledger, { force: true });
				writeFileSync(file, first + f.stored, { mode: 0o600 });
				const managed = await f.start(SessionManager.open(f.own, f.sessions));
				try {
					await managed.session.waitForIdle();
					expect.soft(f.messages).toEqual([]);
					expect.soft(f.diagnostics).toContainEqual(expect.stringMatching(/ledger.*bind/i));
					if (!unbound) expect(await rpc("seed")).toMatchObject({ kind: "ok" });
				} finally {
					await managed.dispose();
				}
				if (unbound) {
					const aside = readdirSync(f.ledgerDir).find((name) =>
						join(f.ledgerDir, name).startsWith(`${file}.untrusted-`),
					);
					expect(aside).toBeDefined();
					expect(readFileSync(join(f.ledgerDir, aside!), "utf8")).toBe(f.stored);
				} else expect(readFileSync(file, "utf8")).toBe(first + f.stored);
			} finally {
				f.dispose();
			}
		},
	);
});
