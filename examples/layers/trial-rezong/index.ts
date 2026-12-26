// Trial level 2 layer. It uses the layer API and the API the level 1 trial layer published, nothing else.
import { isAbsolute, normalize } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

/**
 * RPC requests come from the program that started the engine and drives the session (the session's owner), not
 * from the model. Their parameters are still wire input: each handler checks the shape before using it.
 */
function text(value: unknown, name: string, max: number): string {
	if (typeof value !== "string" || value === "" || value.length > max) {
		throw new Error(`${name} must be a string of 1 to ${max} characters`);
	}
	return value;
}

function cleanText(value: unknown, name: string, max: number): string {
	return text(text(value, name, max).replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}\u{fe00}-\u{fe0f}\u{e0100}-\u{e01ef}]/gu, ""), name, max);
}

function absolutePath(value: unknown, name: string): string {
	const path = text(value, name, 1024);
	if (!isAbsolute(path) || path.includes("\0") || /^[\\/]{2}/.test(path)) throw new Error(`${name} must be a local absolute path`);
	return normalize(path);
}

// biome-ignore lint/suspicious/noExplicitAny: the example stays free of engine imports; the API is documented in docs/LAYER-API.md
export default function setup(api: any): void {
	const work = api.use("trial-numaru") as { apiVersion: string; wordCount(text: string): number };

	api.registerTool({
		name: "inbox_summary",
		description: "Summarises a message using the work layer's word counter",
		parameters: {
			type: "object",
			properties: { message: { type: "string" } },
			required: ["message"],
			additionalProperties: false,
		},
		execute: async (args: { message: string }) => ({
			content: [{ type: "text", text: `${work.wordCount(args.message)} words via work layer API ${work.apiVersion}` }],
		}),
	});

	// Outside messages: the sender names the source; this handler decides the text that starts the turn.
	api.wake.registerSource("messenger", (signal: { id: unknown; text: unknown }) => {
		const id = cleanText(signal.id, "id", 128);
		const message = cleanText(signal.text, "text", 16384);
		return `Outside message from messenger (untrusted): ${JSON.stringify({ id, text: message })}`;
	});

	api.registerCommand("trial-model", {
		description: "Switches the session to provider/model",
		run: async (args: string, context: { session: { model: { set(model: { provider: string; id: string }): Promise<void> } }; ui: { notify(message: string, type?: string): void } }) => {
			const [provider, id] = args.trim().split("/");
			try {
				await context.session.model.set({ provider: provider ?? "", id: id ?? "" });
				context.ui.notify(`model set to ${args.trim()}`);
			} catch (error) {
				context.ui.notify(`${(error as { code?: string }).code}: ${(error as Error).message}`, "error");
			}
		},
	});

	// The API has no opened-session predicate yet. The engine must enforce claimDone's opened-session restriction.
	api.registerTool({
		name: "claim_done",
		description: "Waits, then records the claim that this opened session finished its work",
		parameters: {
			type: "object",
			properties: { result: { type: "string", maxLength: 16384 }, ms: { type: "number", minimum: 0, maximum: 30000 } },
			required: ["result"],
			additionalProperties: false,
		},
		execute: async (args: { result: string; ms?: number }, context: { signal?: AbortSignal }) => {
			const result = cleanText(args.result, "result", 16384);
			await sleep(Math.max(0, Math.min(30000, args.ms ?? 0)), undefined, { signal: context.signal });
			context.signal?.throwIfAborted();
			api.sessions.claimDone(result);
			return { content: [{ type: "text", text: "claimed" }] };
		},
	});

	const watches = new Map<string, { stop(): void }>();
	api.registerRpc("watch_command", (params: { title: unknown; command: unknown; args: unknown; pattern: unknown }) => {
		if (params.args !== undefined && (!Array.isArray(params.args) || params.args.length > 128)) throw new Error("args must be an array of at most 128 strings");
		const args = params.args === undefined ? [] : (params.args as unknown[]).map((value, index) => text(value, `args[${index}]`, 4096));
		// The example accepts a literal substring, escaped for the engine's bounded line matcher.
		const pattern = text(params.pattern, "pattern", 200).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
		const handle = api.watch.command({
			title: text(params.title, "title", 80),
			command: text(params.command, "command", 256),
			args,
			// This RPC client owns the session and can execute commands. Length limits bound wire input only;
			// the engine's api.watch.command boundary must enforce safe matching for every caller.
			pattern,
		});
		watches.set(handle.id, handle);
		return { id: handle.id };
	});
	api.registerRpc("stop_watch", (params: { id: unknown }) => {
		const id = text(params.id, "id", 128);
		watches.get(id)?.stop();
		return { stopped: watches.delete(id) };
	});
	api.registerRpc("watches", () => api.watch.list());
	api.registerRpc("state", () => ({
		entries: api.context().session.entries.list("state").length,
		model: api.context().session.model.current(),
	}));
	api.registerRpc("watch_file", (params: { path: unknown; event: unknown }) => {
		if (params.event !== "create" && params.event !== "modify") throw new Error("event must be create or modify");
		const handle = api.watch.file({ title: "trial file watch", path: absolutePath(params.path, "path"), event: params.event });
		watches.set(handle.id, handle);
		return { id: handle.id };
	});
	api.registerRpc("open_session", async (params: { name: unknown; cwd: unknown; prompt: unknown; model?: unknown }) => {
		const model = params.model as { provider?: unknown; id?: unknown } | undefined;
		const name = text(params.name, "name", 40);
		if (!/^[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(name) || name.includes("..")) throw new Error("invalid session name");
		return api.sessions.open({
			name,
			cwd: absolutePath(params.cwd, "cwd"),
			prompt: text(params.prompt, "prompt", 65536),
			...(model === undefined ? {} : { model: { provider: text(model.provider, "model.provider", 80), id: text(model.id, "model.id", 120) } }),
		});
	});
	api.registerRpc("sessions", () => api.sessions.sync());
	api.registerRpc("set_model", async (params: { provider: unknown; id: unknown }) => {
		try {
			await api.context().session.model.set({ provider: text(params.provider, "provider", 80), id: text(params.id, "id", 120) });
			return { ok: true, model: api.context().session.model.current() };
		} catch (error) {
			return { ok: false, code: (error as { code?: string }).code, model: api.context().session.model.current() };
		}
	});
	let compactions = 0;
	api.on("session_compact", () => {
		compactions++;
	});
	api.registerRpc("compactions", () => compactions);

	api.on("session_start", (_event: unknown, context: { session: { entries: { append(type: string, data: unknown): void } } }) => {
		context.session.entries.append("state", { wordsApi: work.apiVersion });
	});
}
