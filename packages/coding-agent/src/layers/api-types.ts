// The layer API: everything a layer may use. A layer receives one `LayerApi` object in its setup function and
// nothing else from the engine. Every type here is plain data or a function; no engine object is handed out.
// Changing anything in this file changes the public surface: update `version.ts` and `api.snapshot.json` with it.

import type { ImageContent, TextContent } from "@earendil-works/pi-ai";
import type { TSchema } from "typebox";
import type { LayerDiagnostic } from "./errors.ts";
import type { LayerEventMap, LayerEventName } from "./events.ts";
import type { LayerProduct } from "./manifest.ts";

/** The default export of a layer's entry file. */
export type LayerSetup = (api: LayerApi) => void | Promise<void>;

/** How the engine was started. */
export type LayerMode = "tui" | "rpc" | "json" | "print";

/** A provider and model pair. */
export interface LayerModelRef {
	provider: string;
	id: string;
}

/** What the engine tells a layer about itself. */
export interface LayerEngineInfo {
	/** Version of the layer API (`ENGINE_API_VERSION`). */
	apiVersion: string;
	/** Version of the engine build. */
	version: string;
	/** Name shown to users: the product name of the launching layer when there is one, else the engine's. */
	displayName: string;
	/** Names of the engine features a layer can rely on, each with its own version. */
	capabilities: readonly LayerCapability[];
}

/** One engine feature and its version. */
export interface LayerCapability {
	name: string;
	version: string;
}

/** What a layer is told about itself. */
export interface LayerSelf {
	name: string;
	version: string;
	level: number;
	/** Absolute path of the layer folder. */
	dir: string;
	product: LayerProduct | undefined;
}

/** `override: true` lets a higher level replace a name a lower level (or the engine) registered. */
export interface RegisterOptions {
	override?: boolean;
}

/** The result a tool returns to the model. */
export interface LayerToolResult {
	content: (TextContent | ImageContent)[];
	details?: unknown;
	isError?: boolean;
}

/** A tool the model can call. `parameters` is a JSON schema; arguments are checked against it before `execute`. */
export interface LayerTool {
	name: string;
	label?: string;
	description: string;
	parameters: TSchema;
	/** One line for the system prompt's tool list. */
	promptSnippet?: string;
	/**
	 * `direct` (default): the model has the tool from the start. `deferred`: it costs nothing until the model looks for
	 * it with `tool_search`, which the engine then offers; a tool found once stays for the session. Where `tool_search`
	 * is switched off, a deferred tool is offered like a direct one.
	 */
	exposure?: "direct" | "deferred";
	/** More words `tool_search` finds the tool by. Never sent to the model. */
	searchText?: string;
	execute(args: Record<string, unknown>, context: LayerToolContext): Promise<LayerToolResult>;
}

/** A slash command. */
export interface LayerCommand {
	description?: string;
	run(args: string, context: LayerContext): Promise<void> | void;
}

/** A command line flag of the engine that a layer adds. */
export type LayerFlag =
	| { type: "boolean"; description?: string; default?: boolean }
	| { type: "string"; description?: string; default?: string };

/** A keyboard shortcut. `key` uses the engine's key notation, such as `ctrl+shift+k`. */
export interface LayerShortcut {
	description?: string;
	run(context: LayerContext): Promise<void> | void;
}

/** One model of a provider a layer registers. */
export interface LayerProviderModel {
	id: string;
	name?: string;
	reasoning?: boolean;
	contextWindow?: number;
	maxTokens?: number;
}

/**
 * A model provider a layer adds. Either an endpoint that speaks a known wire protocol (`api` + `baseUrl`), or a
 * scripted provider that answers from `respond` (used by tests and offline layers).
 */
export type LayerProvider =
	| {
			kind: "endpoint";
			/** Wire protocol name the engine knows, such as `openai-completions` or `anthropic-messages`. */
			api: string;
			baseUrl: string;
			/** Name of the environment variable holding the key. The layer never sees the key itself. */
			apiKeyEnv?: string;
			headers?: Readonly<Record<string, string>>;
			models: readonly LayerProviderModel[];
	  }
	| {
			kind: "scripted";
			models: readonly LayerProviderModel[];
			/** Returns the next assistant turn for the conversation so far. */
			respond(request: LayerScriptedRequest): Promise<LayerScriptedReply> | LayerScriptedReply;
	  };

/** What a scripted provider is asked. */
export interface LayerScriptedRequest {
	model: string;
	/** Text of the last user message, or of the last tool result when the model is continuing after a tool. */
	lastText: string;
	/** Number of assistant turns already produced in this session by this provider. */
	turn: number;
	/** Names of the tools the model may call. */
	tools: readonly string[];
	/** Results of the tool calls of the previous assistant turn, in order. */
	toolResults: readonly { toolName: string; text: string; isError: boolean }[];
}

/** What a scripted provider answers: text, tool calls, or an error the engine treats like a provider failure. */
export type LayerScriptedReply =
	| { kind: "message"; text?: string; toolCalls?: readonly { name: string; arguments: Record<string, unknown> }[] }
	| { kind: "error"; message: string; status?: number };

/** Screen access. Without a screen (`hasUI` false) dialogs resolve to their documented default at once. */
export interface LayerUi {
	hasUI: boolean;
	notify(message: string, type?: "info" | "warning" | "error"): void;
	/** Sets or clears one status entry of this layer. */
	setStatus(key: string, text: string | undefined): void;
	/** Sets or clears one widget of this layer: fixed lines, or a function called with the width at each draw. */
	setWidget(
		key: string,
		content: readonly string[] | ((width: number) => string[]) | undefined,
		options?: { placement?: "aboveEditor" | "belowEditor" },
	): void;
	setTitle(title: string): void;
	/** What the user has typed and not sent yet. Empty without a terminal. */
	editorText(): string;
	/** Resolves to undefined without a screen or when dismissed. */
	select(title: string, options: readonly string[]): Promise<string | undefined>;
	/** Resolves to false without a screen or when dismissed. */
	confirm(title: string, message: string): Promise<boolean>;
	/** Resolves to undefined without a screen or when dismissed. */
	input(title: string, placeholder?: string): Promise<string | undefined>;
}

/** One record a layer stored in the session. */
export interface LayerEntry {
	id: string;
	type: string;
	data: unknown;
	timestamp: string;
}

/** A layer's own records in the session file. They survive reopening and compaction and are never sent to the model. */
export interface LayerEntries {
	append(type: string, data: unknown): void;
	/** This layer's records on the current branch, oldest first, optionally of one type. */
	list(type?: string): LayerEntry[];
}

/** Reading and changing the session's model. */
export interface LayerModels {
	current(): LayerModelRef | undefined;
	/** Models that have credentials configured. */
	list(): LayerModelRef[];
	/** Switches the running session. Rejects with `LAYER_MODEL_NOT_FOUND` and keeps the current model when unknown. */
	set(model: LayerModelRef): Promise<void>;
}

/** How much the session's model thinks before it answers. */
export type LayerThinkingLevel = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";

/** Reading and changing the thinking level of the running session. The user's default for new sessions stays. */
export interface LayerThinking {
	current(): LayerThinkingLevel;
	/** Levels the current model supports. */
	list(): LayerThinkingLevel[];
	/** Throws `LAYER_INVALID_REGISTRATION` and changes nothing when the model does not support the level. */
	set(level: LayerThinkingLevel): void;
}

/** A message of this layer that was handed over and is not part of the conversation yet. */
export interface LayerQueuedMessage {
	type: string;
	details: unknown;
}

/** One message of the current branch, reduced to what a layer may read. */
export interface LayerBranchMessage {
	role: "user" | "assistant" | "toolResult" | "custom";
	text: string;
	/** Provider and model that produced an assistant message. */
	model: LayerModelRef | undefined;
}

/** The running session. */
export interface LayerSession {
	id(): string | undefined;
	/** Path of the session file, undefined for a session kept in memory only. */
	file(): string | undefined;
	cwd(): string;
	/** Name the session is listed under, undefined when it has none. */
	name(): string | undefined;
	/** Throws `LAYER_INVALID_REGISTRATION` for an empty name. */
	setName(name: string): void;
	isIdle(): boolean;
	abort(): void;
	compact(): void;
	/** Sends text as if the user typed it. While a turn runs, `deliverAs` decides between steering it and queueing. */
	sendUserMessage(text: string, options?: { deliverAs?: "steer" | "followUp" }): void;
	/**
	 * Adds a message of this layer to the conversation. `triggerTurn` starts a turn when the session is idle;
	 * while a turn runs the message is delivered as `deliverAs` says (default: steer).
	 */
	sendMessage(
		message: { type: string; text: string; details?: unknown; display?: boolean },
		options?: { triggerTurn?: boolean; deliverAs?: "steer" | "followUp" | "nextTurn" },
	): void;
	/**
	 * Messages of this layer that wait for the running turn. One that is neither here nor in the conversation while the
	 * session is idle was dropped, for example because the user interrupted the turn.
	 */
	queued(): LayerQueuedMessage[];
	/** Messages of the current branch, oldest first. */
	messages(): LayerBranchMessage[];
	entries: LayerEntries;
	model: LayerModels;
	thinking: LayerThinking;
	/** Tool names the model can call now, and replacing that set. */
	activeTools(): string[];
	setActiveTools(names: readonly string[]): void;
}

/** What every handler of a layer receives. */
export interface LayerContext {
	mode: LayerMode;
	cwd: string;
	ui: LayerUi;
	session: LayerSession;
	/** Aborted when the current turn is cancelled; undefined outside a turn. */
	signal: AbortSignal | undefined;
}

/** What a tool's `execute` receives. */
export interface LayerToolContext extends LayerContext {
	toolCallId: string;
	/** Shows intermediate text for this call while it runs. */
	update(text: string): void;
}

/** A layer's own settings: one JSON file per layer, checked against the schema the layer defined. */
export interface LayerSettings {
	/** Declares the schema and defaults. Must be called once, during setup, before `get` or `set`. */
	define(schema: TSchema, defaults: Record<string, unknown>): void;
	/** Defaults overlaid with the stored values. */
	get(): Record<string, unknown>;
	/** Merges `patch` into the stored values. Throws `LAYER_SETTINGS_INVALID` and writes nothing when the result does not match the schema. */
	set(patch: Record<string, unknown>): void;
	/** Path of the settings file. */
	path(): string;
	/** A folder that belongs to this layer, for its own files. Created on first call. */
	stateDir(): string;
}

/** State of a child session or of a background job. */
export type LayerRunState = "queued" | "running" | "completed" | "failed" | "cancelled" | "interrupted";

/** What starts a child session. */
export interface LayerChildOptions {
	prompt: string;
	/** Defaults to the parent's current model. */
	model?: LayerModelRef;
	/** Names of the parent's tools the child may call. Default: none of the layer tools, the engine's built-in tools only. */
	tools?: readonly string[];
	cwd?: string;
	/** Text appended to the child's system prompt. */
	instructions?: string;
	/** Free text shown in listings. */
	title?: string;
}

/** The final state of a child. */
export interface LayerChildResult {
	id: string;
	state: Exclude<LayerRunState, "queued" | "running">;
	/** Text of the child's last assistant message. */
	text: string;
	error: string | undefined;
	model: LayerModelRef | undefined;
}

/** A running or finished child session. */
export interface LayerChild {
	id: string;
	state(): LayerRunState;
	/** Adds an instruction: steers the running turn, or starts a new turn when the child is waiting. */
	steer(text: string): void;
	cancel(): void;
	/** Calls `listener` with each piece of assistant text as it arrives. Returns the unsubscribe function. */
	onOutput(listener: (text: string) => void): () => void;
	/** All assistant text so far. */
	output(): string;
	result(): Promise<LayerChildResult>;
}

/** Child sessions: separate conversations inside this process that the layer starts and follows. */
export interface LayerChildren {
	spawn(options: LayerChildOptions): LayerChild;
	get(id: string): LayerChild | undefined;
	list(): { id: string; title: string; state: LayerRunState }[];
	/** Most children that run at once; the rest wait as `queued`. */
	limit(): number;
}

/** A background job of a layer, recorded in the ledger. */
export interface LayerJob {
	id: string;
	state(): LayerRunState;
	cancel(): void;
	result(): Promise<{ id: string; state: Exclude<LayerRunState, "queued" | "running">; text: string }>;
}

/** Background jobs. A finished job wakes the session exactly once with its result. */
export interface LayerJobs {
	/**
	 * Starts `run` in the background. When it settles, the session receives one message with the result:
	 * a new turn when idle, a steer while a turn runs. `deliver: false` records the result without waking.
	 */
	start(spec: { title: string; run(signal: AbortSignal): Promise<string>; deliver?: boolean }): LayerJob;
	get(id: string): LayerJob | undefined;
	/** Every job of this session, including those of earlier processes (`interrupted` when their process died). */
	list(): { id: string; title: string; state: LayerRunState; text: string | undefined }[];
}

/** A signal that arrived from outside the process. */
export interface LayerWakeSignal {
	/** Sender-chosen id. A second signal with the same source and id is acknowledged and dropped. */
	id: string;
	source: string;
	text: string;
	/** ISO time the engine accepted it. */
	receivedAt: string;
}

/** Waking the session from outside: another process hands in a signal, the session starts or steers a turn. */
export interface LayerWake {
	/**
	 * Accepts signals for `source`. `handler` may return the text to put into the conversation; returning
	 * undefined uses the signal's own text, returning null accepts the signal without starting a turn.
	 */
	registerSource(
		source: string,
		handler: (
			signal: LayerWakeSignal,
			context: LayerContext,
		) => Promise<string | null | undefined> | string | null | undefined,
	): void;
	/** Names registered by this layer. */
	sources(): string[];
}

/** One standing watch. */
export interface LayerWatchHandle {
	id: string;
	stop(): void;
}

/** Watches: the session is woken when a command prints a matching line or a file appears or changes. */
export interface LayerWatch {
	/** Runs `command` and wakes the session with each output line matching `pattern` (a regular expression). */
	command(spec: {
		title: string;
		command: string;
		args?: readonly string[];
		pattern: string;
		cwd?: string;
	}): LayerWatchHandle;
	/** Wakes the session once when `path` is created (`create`) or changed (`modify`). */
	file(spec: { title: string; path: string; event: "create" | "modify" }): LayerWatchHandle;
	/** Standing watches of this session; watches of an earlier process are started again on resume. */
	list(): { id: string; title: string; kind: "command" | "file" }[];
}

/** State of a session opened in its own process. */
export type LayerOpenedState = "working" | "done-claimed" | "closed" | "failed" | "lost";

/** One row of the registry of opened sessions. */
export interface LayerOpenedSession {
	name: string;
	pid: number | undefined;
	sessionId: string | undefined;
	cwd: string;
	model: LayerModelRef | undefined;
	state: LayerOpenedState;
	/** Text of the done claim or of the final answer. */
	result: string | undefined;
	history: readonly { state: LayerOpenedState; at: string }[];
}

/** Sessions in their own processes: they keep running when this session ends, and report back through the registry. */
export interface LayerSessions {
	/** Starts a separate engine process in `cwd` with `prompt`. Rejects when `name` is already in the registry. */
	open(spec: { name: string; cwd: string; prompt: string; model?: LayerModelRef }): Promise<LayerOpenedSession>;
	list(): LayerOpenedSession[];
	get(name: string): LayerOpenedSession | undefined;
	/** Compares the registry with live processes: a dead `working` session becomes `lost`. Never removes a row. */
	sync(): LayerOpenedSession[];
	/** Called from inside an opened session: records its claim that the work is done, with the result text. */
	claimDone(result: string): void;
	/** Calls `listener` when a row changes state. Returns the unsubscribe function. */
	onChange(listener: (session: LayerOpenedSession) => void): () => void;
}

/** The one object a layer receives. */
export interface LayerApi {
	engine: LayerEngineInfo;
	layer: LayerSelf;

	/** Registers a tool. Throws `LAYER_CONFLICT` when the name is taken and this layer may not replace it. */
	registerTool(tool: LayerTool, options?: RegisterOptions): void;
	registerCommand(name: string, command: LayerCommand, options?: RegisterOptions): void;
	registerFlag(name: string, flag: LayerFlag, options?: RegisterOptions): void;
	/** Value of a flag this layer registered. */
	getFlag(name: string): boolean | string | undefined;
	registerShortcut(key: string, shortcut: LayerShortcut, options?: RegisterOptions): void;
	registerProvider(name: string, provider: LayerProvider, options?: RegisterOptions): void;
	/** Answers a custom request of an RPC client: `{ "type": "layer_request", "layer", "method", "params" }`. */
	registerRpc(method: string, handler: (params: unknown, context: LayerContext) => Promise<unknown> | unknown): void;

	/**
	 * Subscribes to an engine event. Only during setup: handlers of lower levels run before handlers of higher
	 * levels because lower levels are set up first. Returns the unsubscribe function.
	 */
	on<Name extends LayerEventName>(
		event: Name,
		handler: (
			event: LayerEventMap[Name]["event"],
			context: LayerContext,
		) => LayerHandlerReturn<LayerEventMap[Name]["result"]>,
	): () => void;

	/**
	 * Approves shell calls (`bash`, `powershell`) that the permission rules would ask about, in this session and its
	 * child sessions, while `when` returns true. It is asked at every such call. A call the rules deny stays denied, and
	 * other tools still ask. Only during setup. Meant for a mode the user turned on for this process.
	 */
	approveShell(when: () => boolean): void;

	/** Writes one record of this layer into the event output (JSON and RPC modes): `{ type: "layer_event", layer, name, data }`. */
	emit(name: string, data: unknown): void;

	/** Publishes this layer's own API for the layers above it. */
	expose(api: object): void;
	/** The API a required layer published. Throws `LAYER_API_NOT_DECLARED` for a layer not listed in `requires`. */
	use<T extends object>(layer: string): T;

	/** The current session and screen, for code that runs outside a handler. */
	context(): LayerContext;
	settings: LayerSettings;
	children: LayerChildren;
	jobs: LayerJobs;
	wake: LayerWake;
	watch: LayerWatch;
	sessions: LayerSessions;
	/** Problems the engine recorded about this layer. */
	diagnostics(): LayerDiagnostic[];
}

/** What a handler may return: the event's result type, or nothing. */
export type LayerHandlerReturn<Result> = Promise<Result | undefined> | Result | undefined;
