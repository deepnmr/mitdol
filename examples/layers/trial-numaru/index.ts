// Trial level 1 layer. It uses only the layer API object it is given: no import from the engine.
// Model replies are scripted so every check runs without a network.
// For tests only: the scripted model obeys any text it is given and calls any tool named in it, also tools of
// other layers (the checks drive them this way). Only the engine's permission rules stand in between.
import { setTimeout as sleep } from "node:timers/promises";

/** What this layer publishes for the layers above it. */
export interface TrialNumaruApi {
	apiVersion: string;
	wordCount(text: string): number;
}

function wordCount(text: string): number {
	return text.split(/\s+/).filter((word) => word !== "").length;
}

/** The scripted model: asks for the word_count tool when told to, reports the tool result, else echoes. */
function respond(request: { lastText: string; toolResults: readonly { toolName: string; text: string }[]; model: string }) {
	const [toolResult] = request.toolResults;
	if (toolResult !== undefined) {
		return { kind: "message" as const, text: `${request.model} got ${toolResult.toolName}: ${toolResult.text}` };
	}
	const fail = /^fail with (\d+)/.exec(request.lastText);
	// Only the first model fails, so a fallback to the second one can be shown.
	if (fail !== null && request.model === "model-a") {
		return { kind: "error" as const, message: "scripted failure", status: Number(fail[1]) };
	}
	const count = /^count words: (.*)$/s.exec(request.lastText);
	if (count !== null) {
		return { kind: "message" as const, toolCalls: [{ name: "word_count", arguments: { text: count[1] ?? "" } }] };
	}
	const call = /^call tool (\S+) with (.*)$/s.exec(request.lastText);
	if (call !== null) {
		return { kind: "message" as const, toolCalls: [{ name: call[1] ?? "", arguments: JSON.parse(call[2] ?? "{}") }] };
	}
	return { kind: "message" as const, text: `${request.model} echo: ${request.lastText}` };
}

// biome-ignore lint/suspicious/noExplicitAny: the example stays free of engine imports; the API is documented in docs/LAYER-API.md
export default function setup(api: any): void {
	api.registerProvider("trial", {
		kind: "scripted",
		models: [{ id: "model-a" }, { id: "model-b" }],
		respond,
	});

	api.registerTool({
		name: "word_count",
		description: "Counts the words of a text",
		parameters: {
			type: "object",
			properties: { text: { type: "string", description: "Text to count" } },
			required: ["text"],
			additionalProperties: false,
		},
		execute: async (args: { text: string }) => ({
			content: [{ type: "text", text: String(wordCount(args.text)) }],
			details: { words: wordCount(args.text) },
		}),
	});

	api.registerTool({
		name: "wait_tool",
		description: "Waits the given number of milliseconds",
		parameters: { type: "object", properties: { ms: { type: "number", minimum: 0, maximum: 30000 } }, required: ["ms"], additionalProperties: false },
		execute: async (args: { ms: number }, context: { signal?: AbortSignal }) => {
			await sleep(Math.max(0, Math.min(30000, args.ms)), undefined, { signal: context.signal });
			return { content: [{ type: "text", text: `waited ${args.ms}` }] };
		},
	});

	api.registerFlag("trial-greeting", { type: "string", description: "Greeting the trial layer records", default: "hello" });
	api.settings.define(
		{ type: "object", properties: { greeting: { type: "string" }, runs: { type: "number" } }, required: ["greeting", "runs"] },
		{ greeting: "hello", runs: 0 },
	);

	api.registerCommand("trial-status", {
		description: "Shows what the trial layer knows",
		run: (_args: string, context: { ui: { notify(message: string): void } }) => {
			context.ui.notify(`${api.layer.name} ${api.layer.version} on layer API ${api.engine.apiVersion}`);
		},
	});

	api.registerRpc("ping", (params: unknown) => ({ pong: true, layer: api.layer.name, params }));

	api.on("session_start", (_event: unknown, context: { ui: { setStatus(key: string, text: string): void }; session: { entries: { append(type: string, data: unknown): void } } }) => {
		context.ui.setStatus("trial", `${api.engine.displayName} ready`);
		context.session.entries.append("started", { greeting: api.getFlag("trial-greeting") });
		api.settings.set({ runs: (api.settings.get().runs as number) + 1 });
	});
	api.on("agent_end", () => {
		api.emit("turn_done", { layer: api.layer.name });
	});

	const published: TrialNumaruApi = { apiVersion: "0.1.0", wordCount };
	api.expose(published);
}
