# 층 API (LAYER-API)

이 문서는 `packages/coding-agent/src/layers/` 의 공개 형식 파일에서 생성한다(`node scripts/layer-api.mjs --write`). 손으로 고치지 않는다.
층 API 버전: `1.6.0`. 공개 기호 59개.

층은 설정 함수 하나를 기본으로 내보내고, 엔진은 그 함수에 `LayerApi` 객체 하나를 넘긴다. 쓰는 법과 예시는 `docs/LAYERS.md` 에 있다.

## api-types.ts

### LayerSetup

The default export of a layer's entry file.

```ts
export type LayerSetup = (api: LayerApi) => void | Promise<void>;

/** How the engine was started. */
export type LayerMode = "tui" | "rpc" | "json" | "print";
```

### LayerMode

How the engine was started.

```ts
export type LayerMode = "tui" | "rpc" | "json" | "print";

/** A provider and model pair. */
export interface LayerModelRef {
	provider: string;
	id: string;
}
```

### LayerModelRef

A provider and model pair.

```ts
export interface LayerModelRef {
	provider: string;
	id: string;
}
```

### LayerEngineInfo

What the engine tells a layer about itself.

```ts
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
```

### LayerCapability

Version of the layer API (`ENGINE_API_VERSION`). */ apiVersion: string; /** Version of the engine build. */ version: string; /** Name shown to users: the product name of the launching layer when there is one, else the engine's. */ displayName: string; /** Names of the engine features a layer can rely on, each with its own version. */ capabilities: readonly LayerCapability[]; } /** One engine feature and its version.

```ts
export interface LayerCapability {
	name: string;
	version: string;
}
```

### LayerSelf

What a layer is told about itself.

```ts
export interface LayerSelf {
	name: string;
	version: string;
	level: number;
	/** Absolute path of the layer folder. */
	dir: string;
	product: LayerProduct | undefined;
}
```

### RegisterOptions

Absolute path of the layer folder. */ dir: string; product: LayerProduct | undefined; } /** `override: true` lets a higher level replace a name a lower level (or the engine) registered.

```ts
export interface RegisterOptions {
	override?: boolean;
}
```

### LayerToolResult

The result a tool returns to the model.

```ts
export interface LayerToolResult {
	content: (TextContent | ImageContent)[];
	details?: unknown;
	isError?: boolean;
}
```

### LayerTool

A tool the model can call. `parameters` is a JSON schema; arguments are checked against it before `execute`.

```ts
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
```

### LayerCommand

One line for the system prompt's tool list. */ promptSnippet?: string; /** `direct` (default): the model has the tool from the start. `deferred`: it costs nothing until the model looks for it with `tool_search`, which the engine then offers; a tool found once stays for the session. Where `tool_search` is switched off, a deferred tool is offered like a direct one. / exposure?: "direct" | "deferred"; /** More words `tool_search` finds the tool by. Never sent to the model. */ searchText?: string; execute(args: Record<string, unknown>, context: LayerToolContext): Promise<LayerToolResult>; } /** A slash command.

```ts
export interface LayerCommand {
	description?: string;
	run(args: string, context: LayerContext): Promise<void> | void;
}
```

### LayerFlag

A command line flag of the engine that a layer adds.

```ts
export type LayerFlag =
	| { type: "boolean"; description?: string; default?: boolean }
	| { type: "string"; description?: string; default?: string };
```

### LayerShortcut

A keyboard shortcut. `key` uses the engine's key notation, such as `ctrl+shift+k`.

```ts
export interface LayerShortcut {
	description?: string;
	run(context: LayerContext): Promise<void> | void;
}
```

### LayerProviderModel

One model of a provider a layer registers.

```ts
export interface LayerProviderModel {
	id: string;
	name?: string;
	reasoning?: boolean;
	contextWindow?: number;
	maxTokens?: number;
}
```

### LayerProvider

A model provider a layer adds. Either an endpoint that speaks a known wire protocol (`api` + `baseUrl`), or a scripted provider that answers from `respond` (used by tests and offline layers).

```ts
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
```

### LayerScriptedRequest

Wire protocol name the engine knows, such as `openai-completions` or `anthropic-messages`. */ api: string; baseUrl: string; /** Name of the environment variable holding the key. The layer never sees the key itself. */ apiKeyEnv?: string; headers?: Readonly<Record<string, string>>; models: readonly LayerProviderModel[]; } | { kind: "scripted"; models: readonly LayerProviderModel[]; /** Returns the next assistant turn for the conversation so far. */ respond(request: LayerScriptedRequest): Promise<LayerScriptedReply> | LayerScriptedReply; }; /** What a scripted provider is asked.

```ts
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
```

### LayerScriptedReply

Text of the last user message, or of the last tool result when the model is continuing after a tool. */ lastText: string; /** Number of assistant turns already produced in this session by this provider. */ turn: number; /** Names of the tools the model may call. */ tools: readonly string[]; /** Results of the tool calls of the previous assistant turn, in order. */ toolResults: readonly { toolName: string; text: string; isError: boolean }[]; } /** What a scripted provider answers: text, tool calls, or an error the engine treats like a provider failure.

```ts
export type LayerScriptedReply =
	| { kind: "message"; text?: string; toolCalls?: readonly { name: string; arguments: Record<string, unknown> }[] }
	| { kind: "error"; message: string; status?: number };
```

### LayerUi

Screen access. Without a screen (`hasUI` false) dialogs resolve to their documented default at once.

```ts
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
```

### LayerEntry

Sets or clears one status entry of this layer. */ setStatus(key: string, text: string | undefined): void; /** Sets or clears one widget of this layer: fixed lines, or a function called with the width at each draw. */ setWidget( key: string, content: readonly string[] | ((width: number) => string[]) | undefined, options?: { placement?: "aboveEditor" | "belowEditor" }, ): void; setTitle(title: string): void; /** What the user has typed and not sent yet. Empty without a terminal. */ editorText(): string; /** Resolves to undefined without a screen or when dismissed. */ select(title: string, options: readonly string[]): Promise<string | undefined>; /** Resolves to false without a screen or when dismissed. */ confirm(title: string, message: string): Promise<boolean>; /** Resolves to undefined without a screen or when dismissed. */ input(title: string, placeholder?: string): Promise<string | undefined>; } /** One record a layer stored in the session.

```ts
export interface LayerEntry {
	id: string;
	type: string;
	data: unknown;
	timestamp: string;
}
```

### LayerEntries

A layer's own records in the session file. They survive reopening and compaction and are never sent to the model.

```ts
export interface LayerEntries {
	append(type: string, data: unknown): void;
	/** This layer's records on the current branch, oldest first, optionally of one type. */
	list(type?: string): LayerEntry[];
}
```

### LayerModels

This layer's records on the current branch, oldest first, optionally of one type. */ list(type?: string): LayerEntry[]; } /** Reading and changing the session's model.

```ts
export interface LayerModels {
	current(): LayerModelRef | undefined;
	/** Models that have credentials configured. */
	list(): LayerModelRef[];
	/** Switches the running session. Rejects with `LAYER_MODEL_NOT_FOUND` and keeps the current model when unknown. */
	set(model: LayerModelRef): Promise<void>;
}
```

### LayerThinkingLevel

Models that have credentials configured. */ list(): LayerModelRef[]; /** Switches the running session. Rejects with `LAYER_MODEL_NOT_FOUND` and keeps the current model when unknown. */ set(model: LayerModelRef): Promise<void>; } /** How much the session's model thinks before it answers.

```ts
export type LayerThinkingLevel = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";

/** Reading and changing the thinking level of the running session. The user's default for new sessions stays. */
export interface LayerThinking {
	current(): LayerThinkingLevel;
	/** Levels the current model supports. */
	list(): LayerThinkingLevel[];
	/** Throws `LAYER_INVALID_REGISTRATION` and changes nothing when the model does not support the level. */
	set(level: LayerThinkingLevel): void;
}
```

### LayerThinking

Reading and changing the thinking level of the running session. The user's default for new sessions stays.

```ts
export interface LayerThinking {
	current(): LayerThinkingLevel;
	/** Levels the current model supports. */
	list(): LayerThinkingLevel[];
	/** Throws `LAYER_INVALID_REGISTRATION` and changes nothing when the model does not support the level. */
	set(level: LayerThinkingLevel): void;
}
```

### LayerQueuedMessage

Levels the current model supports. */ list(): LayerThinkingLevel[]; /** Throws `LAYER_INVALID_REGISTRATION` and changes nothing when the model does not support the level. */ set(level: LayerThinkingLevel): void; } /** A message of this layer that was handed over and is not part of the conversation yet.

```ts
export interface LayerQueuedMessage {
	type: string;
	details: unknown;
}
```

### LayerBranchMessage

One message of the current branch, reduced to what a layer may read.

```ts
export interface LayerBranchMessage {
	role: "user" | "assistant" | "toolResult" | "custom";
	text: string;
	/** Provider and model that produced an assistant message. */
	model: LayerModelRef | undefined;
}
```

### LayerSession

Provider and model that produced an assistant message. */ model: LayerModelRef | undefined; } /** The running session.

```ts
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
```

### LayerContext

Path of the session file, undefined for a session kept in memory only. */ file(): string | undefined; cwd(): string; /** Name the session is listed under, undefined when it has none. */ name(): string | undefined; /** Throws `LAYER_INVALID_REGISTRATION` for an empty name. */ setName(name: string): void; isIdle(): boolean; abort(): void; compact(): void; /** Sends text as if the user typed it. While a turn runs, `deliverAs` decides between steering it and queueing. */ sendUserMessage(text: string, options?: { deliverAs?: "steer" | "followUp" }): void; /** Adds a message of this layer to the conversation. `triggerTurn` starts a turn when the session is idle; while a turn runs the message is delivered as `deliverAs` says (default: steer). / sendMessage( message: { type: string; text: string; details?: unknown; display?: boolean }, options?: { triggerTurn?: boolean; deliverAs?: "steer" | "followUp" | "nextTurn" }, ): void; /** Messages of this layer that wait for the running turn. One that is neither here nor in the conversation while the session is idle was dropped, for example because the user interrupted the turn. / queued(): LayerQueuedMessage[]; /** Messages of the current branch, oldest first. */ messages(): LayerBranchMessage[]; entries: LayerEntries; model: LayerModels; thinking: LayerThinking; /** Tool names the model can call now, and replacing that set. */ activeTools(): string[]; setActiveTools(names: readonly string[]): void; } /** What every handler of a layer receives.

```ts
export interface LayerContext {
	mode: LayerMode;
	cwd: string;
	ui: LayerUi;
	session: LayerSession;
	/** Aborted when the current turn is cancelled; undefined outside a turn. */
	signal: AbortSignal | undefined;
}
```

### LayerToolContext

Aborted when the current turn is cancelled; undefined outside a turn. */ signal: AbortSignal | undefined; } /** What a tool's `execute` receives.

```ts
export interface LayerToolContext extends LayerContext {
	toolCallId: string;
	/** Shows intermediate text for this call while it runs. */
	update(text: string): void;
}
```

### LayerSettings

Shows intermediate text for this call while it runs. */ update(text: string): void; } /** A layer's own settings: one JSON file per layer, checked against the schema the layer defined.

```ts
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
```

### LayerRunState

Declares the schema and defaults. Must be called once, during setup, before `get` or `set`. */ define(schema: TSchema, defaults: Record<string, unknown>): void; /** Defaults overlaid with the stored values. */ get(): Record<string, unknown>; /** Merges `patch` into the stored values. Throws `LAYER_SETTINGS_INVALID` and writes nothing when the result does not match the schema. */ set(patch: Record<string, unknown>): void; /** Path of the settings file. */ path(): string; /** A folder that belongs to this layer, for its own files. Created on first call. */ stateDir(): string; } /** State of a child session or of a background job.

```ts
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
```

### LayerChildOptions

What starts a child session.

```ts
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
```

### LayerChildResult

Defaults to the parent's current model. */ model?: LayerModelRef; /** Names of the parent's tools the child may call. Default: none of the layer tools, the engine's built-in tools only. */ tools?: readonly string[]; cwd?: string; /** Text appended to the child's system prompt. */ instructions?: string; /** Free text shown in listings. */ title?: string; } /** The final state of a child.

```ts
export interface LayerChildResult {
	id: string;
	state: Exclude<LayerRunState, "queued" | "running">;
	/** Text of the child's last assistant message. */
	text: string;
	error: string | undefined;
	model: LayerModelRef | undefined;
}
```

### LayerChild

Text of the child's last assistant message. */ text: string; error: string | undefined; model: LayerModelRef | undefined; } /** A running or finished child session.

```ts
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
```

### LayerChildren

Adds an instruction: steers the running turn, or starts a new turn when the child is waiting. */ steer(text: string): void; cancel(): void; /** Calls `listener` with each piece of assistant text as it arrives. Returns the unsubscribe function. */ onOutput(listener: (text: string) => void): () => void; /** All assistant text so far. */ output(): string; result(): Promise<LayerChildResult>; } /** Child sessions: separate conversations inside this process that the layer starts and follows.

```ts
export interface LayerChildren {
	spawn(options: LayerChildOptions): LayerChild;
	get(id: string): LayerChild | undefined;
	list(): { id: string; title: string; state: LayerRunState }[];
	/** Most children that run at once; the rest wait as `queued`. */
	limit(): number;
}
```

### LayerJob

Most children that run at once; the rest wait as `queued`. */ limit(): number; } /** A background job of a layer, recorded in the ledger.

```ts
export interface LayerJob {
	id: string;
	state(): LayerRunState;
	cancel(): void;
	result(): Promise<{ id: string; state: Exclude<LayerRunState, "queued" | "running">; text: string }>;
}
```

### LayerJobs

Background jobs. A finished job wakes the session exactly once with its result.

```ts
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
```

### LayerWakeSignal

Starts `run` in the background. When it settles, the session receives one message with the result: a new turn when idle, a steer while a turn runs. `deliver: false` records the result without waking. / start(spec: { title: string; run(signal: AbortSignal): Promise<string>; deliver?: boolean }): LayerJob; get(id: string): LayerJob | undefined; /** Every job of this session, including those of earlier processes (`interrupted` when their process died). */ list(): { id: string; title: string; state: LayerRunState; text: string | undefined }[]; } /** A signal that arrived from outside the process.

```ts
export interface LayerWakeSignal {
	/** Sender-chosen id. A second signal with the same source and id is acknowledged and dropped. */
	id: string;
	source: string;
	text: string;
	/** ISO time the engine accepted it. */
	receivedAt: string;
}
```

### LayerWake

Sender-chosen id. A second signal with the same source and id is acknowledged and dropped. */ id: string; source: string; text: string; /** ISO time the engine accepted it. */ receivedAt: string; } /** Waking the session from outside: another process hands in a signal, the session starts or steers a turn.

```ts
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
```

### LayerWatchHandle

Accepts signals for `source`. `handler` may return the text to put into the conversation; returning undefined uses the signal's own text, returning null accepts the signal without starting a turn. / registerSource( source: string, handler: ( signal: LayerWakeSignal, context: LayerContext, ) => Promise<string | null | undefined> | string | null | undefined, ): void; /** Names registered by this layer. */ sources(): string[]; } /** One standing watch.

```ts
export interface LayerWatchHandle {
	id: string;
	stop(): void;
}
```

### LayerWatch

Watches: the session is woken when a command prints a matching line or a file appears or changes.

```ts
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
```

### LayerOpenedState

Runs `command` and wakes the session with each output line matching `pattern` (a regular expression). */ command(spec: { title: string; command: string; args?: readonly string[]; pattern: string; cwd?: string; }): LayerWatchHandle; /** Wakes the session once when `path` is created (`create`) or changed (`modify`). */ file(spec: { title: string; path: string; event: "create" | "modify" }): LayerWatchHandle; /** Standing watches of this session; watches of an earlier process are started again on resume. */ list(): { id: string; title: string; kind: "command" | "file" }[]; } /** State of a session opened in its own process.

```ts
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
```

### LayerOpenedSession

One row of the registry of opened sessions.

```ts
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
```

### LayerSessions

Text of the done claim or of the final answer. */ result: string | undefined; history: readonly { state: LayerOpenedState; at: string }[]; } /** Sessions in their own processes: they keep running when this session ends, and report back through the registry.

```ts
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
```

### LayerApi

Starts a separate engine process in `cwd` with `prompt`. Rejects when `name` is already in the registry. */ open(spec: { name: string; cwd: string; prompt: string; model?: LayerModelRef }): Promise<LayerOpenedSession>; list(): LayerOpenedSession[]; get(name: string): LayerOpenedSession | undefined; /** Compares the registry with live processes: a dead `working` session becomes `lost`. Never removes a row. */ sync(): LayerOpenedSession[]; /** Called from inside an opened session: records its claim that the work is done, with the result text. */ claimDone(result: string): void; /** Calls `listener` when a row changes state. Returns the unsubscribe function. */ onChange(listener: (session: LayerOpenedSession) => void): () => void; } /** The one object a layer receives.

```ts
export interface LayerApi {
	engine: LayerEngineInfo;
	layer: LayerSelf;
```

### LayerHandlerReturn

Registers a tool. Throws `LAYER_CONFLICT` when the name is taken and this layer may not replace it. */ registerTool(tool: LayerTool, options?: RegisterOptions): void; registerCommand(name: string, command: LayerCommand, options?: RegisterOptions): void; registerFlag(name: string, flag: LayerFlag, options?: RegisterOptions): void; /** Value of a flag this layer registered. */ getFlag(name: string): boolean | string | undefined; registerShortcut(key: string, shortcut: LayerShortcut, options?: RegisterOptions): void; registerProvider(name: string, provider: LayerProvider, options?: RegisterOptions): void; /** Answers a custom request of an RPC client: `{ "type": "layer_request", "layer", "method", "params" }`. */ registerRpc(method: string, handler: (params: unknown, context: LayerContext) => Promise<unknown> | unknown): void; /** Subscribes to an engine event. Only during setup: handlers of lower levels run before handlers of higher levels because lower levels are set up first. Returns the unsubscribe function. / on<Name extends LayerEventName>( event: Name, handler: ( event: LayerEventMap[Name]["event"], context: LayerContext, ) => LayerHandlerReturn<LayerEventMap[Name]["result"]>, ): () => void; /** Approves shell calls (`bash`, `powershell`) that the permission rules would ask about, in this session and its child sessions, while `when` returns true. It is asked at every such call. A call the rules deny stays denied, and other tools still ask. Only during setup. Meant for a mode the user turned on for this process. / approveShell(when: () => boolean): void; /** Writes one record of this layer into the event output (JSON and RPC modes): `{ type: "layer_event", layer, name, data }`. */ emit(name: string, data: unknown): void; /** Publishes this layer's own API for the layers above it. */ expose(api: object): void; /** The API a required layer published. Throws `LAYER_API_NOT_DECLARED` for a layer not listed in `requires`. */ use<T extends object>(layer: string): T; /** The current session and screen, for code that runs outside a handler. */ context(): LayerContext; settings: LayerSettings; children: LayerChildren; jobs: LayerJobs; wake: LayerWake; watch: LayerWatch; sessions: LayerSessions; /** Problems the engine recorded about this layer. */ diagnostics(): LayerDiagnostic[]; } /** What a handler may return: the event's result type, or nothing.

```ts
export type LayerHandlerReturn<Result> = Promise<Result | undefined> | Result | undefined;
```

## events.ts

### ModelFallbackEvent

The engine switched one request to the next fallback model. An engine event of its own, not an upstream one.

```ts
export interface ModelFallbackEvent {
	type: "model_fallback";
	from: { provider: string; id: string };
	to: { provider: string; id: string };
	reason: "server_error" | "rate_limit" | "auth" | "connection" | "model_not_found";
	message: string;
}
```

### LayerEventMap

Event name to its data and handler result. `undefined` result: the handler's return value is ignored.

```ts
export interface LayerEventMap {
	model_fallback: { event: ModelFallbackEvent; result: undefined };
	resources_discover: { event: ResourcesDiscoverEvent; result: ResourcesDiscoverResult };
	session_start: { event: SessionStartEvent; result: undefined };
	session_info_changed: { event: SessionInfoChangedEvent; result: undefined };
	session_before_switch: { event: SessionBeforeSwitchEvent; result: SessionBeforeSwitchResult };
	session_before_fork: { event: SessionBeforeForkEvent; result: SessionBeforeForkResult };
	session_before_compact: { event: SessionBeforeCompactEvent; result: SessionBeforeCompactResult };
	session_compact: { event: SessionCompactEvent; result: undefined };
	session_compact_failed: { event: SessionCompactFailedEvent; result: undefined };
	session_shutdown: { event: SessionShutdownEvent; result: undefined };
	mcp_servers_change: { event: McpServersChangeEvent; result: undefined };
	session_before_tree: { event: SessionBeforeTreeEvent; result: SessionBeforeTreeResult };
	session_tree: { event: SessionTreeEvent; result: undefined };
	context: { event: ContextEvent; result: ContextEventResult };
	context_with_system: { event: ContextWithSystemEvent; result: ContextEventResult };
	cache_warming_decision: { event: CacheWarmingDecisionEvent; result: CacheWarmingDecisionEventResult };
	before_provider_request: { event: BeforeProviderRequestEvent; result: BeforeProviderRequestEventResult };
	before_provider_headers: { event: BeforeProviderHeadersEvent; result: undefined };
	after_provider_response: { event: AfterProviderResponseEvent; result: undefined };
	provider_stream_event: { event: ProviderStreamEvent; result: undefined };
	before_agent_start: { event: BeforeAgentStartEvent; result: BeforeAgentStartEventResult };
	agent_start: { event: AgentStartEvent; result: undefined };
	agent_end: { event: AgentEndEvent; result: undefined };
	agent_before_settle: { event: AgentBeforeSettleEvent; result: AgentBeforeSettleEventResult };
	agent_settled: { event: AgentSettledEvent; result: undefined };
	ui_prompt_start: { event: UIPromptStartEvent; result: undefined };
	ui_prompt_end: { event: UIPromptEndEvent; result: undefined };
	turn_start: { event: TurnStartEvent; result: undefined };
	turn_end: { event: TurnEndEvent; result: TurnEndEventResult };
	message_start: { event: MessageStartEvent; result: undefined };
	message_update: { event: MessageUpdateEvent; result: undefined };
	message_end: { event: MessageEndEvent; result: MessageEndEventResult };
	tool_execution_start: { event: ToolExecutionStartEvent; result: undefined };
	tool_execution_update: { event: ToolExecutionUpdateEvent; result: undefined };
	tool_execution_end: { event: ToolExecutionEndEvent; result: undefined };
	model_select: { event: ModelSelectEvent; result: undefined };
	thinking_level_select: { event: ThinkingLevelSelectEvent; result: undefined };
	tool_call: { event: ToolCallEvent; result: ToolCallEventResult };
	tool_result: { event: ToolResultEvent; result: ToolResultEventResult };
	user_bash: { event: UserBashEvent; result: UserBashEventResult };
	input: { event: InputEvent; result: InputEventResult };
}
```

### LayerEventName

Name of an event a layer can subscribe to.

```ts
export type LayerEventName = keyof LayerEventMap;

/** Every event name, in the order the layer API documents them. */
export const LAYER_EVENT_NAMES: readonly LayerEventName[] = [
	"model_fallback",
	"resources_discover",
	"session_start",
	"session_info_changed",
	"session_before_switch",
	"session_before_fork",
	"session_before_compact",
	"session_compact",
	"session_compact_failed",
	"session_shutdown",
	"mcp_servers_change",
	"session_before_tree",
	"session_tree",
	"context",
	"context_with_system",
	"cache_warming_decision",
	"before_provider_request",
	"before_provider_headers",
	"after_provider_response",
	"provider_stream_event",
	"before_agent_start",
	"agent_start",
	"agent_end",
	"agent_before_settle",
	"agent_settled",
	"ui_prompt_start",
	"ui_prompt_end",
	"turn_start",
	"turn_end",
	"message_start",
	"message_update",
	"message_end",
	"tool_execution_start",
	"tool_execution_update",
	"tool_execution_end",
	"model_select",
	"thinking_level_select",
	"tool_call",
	"tool_result",
	"user_bash",
	"input",
];
```

### LAYER_EVENT_NAMES

Every event name, in the order the layer API documents them.

```ts
export const LAYER_EVENT_NAMES: readonly LayerEventName[] = [
	"model_fallback",
	"resources_discover",
	"session_start",
	"session_info_changed",
	"session_before_switch",
	"session_before_fork",
	"session_before_compact",
	"session_compact",
	"session_compact_failed",
	"session_shutdown",
	"mcp_servers_change",
	"session_before_tree",
	"session_tree",
	"context",
	"context_with_system",
	"cache_warming_decision",
	"before_provider_request",
	"before_provider_headers",
	"after_provider_response",
	"provider_stream_event",
	"before_agent_start",
	"agent_start",
	"agent_end",
	"agent_before_settle",
	"agent_settled",
	"ui_prompt_start",
	"ui_prompt_end",
	"turn_start",
	"turn_end",
	"message_start",
	"message_update",
	"message_end",
	"tool_execution_start",
	"tool_execution_update",
	"tool_execution_end",
	"model_select",
	"thinking_level_select",
	"tool_call",
	"tool_result",
	"user_bash",
	"input",
];
```

### ENGINE_OWN_EVENTS

Events this engine raises itself; the host delivers them to layers in mount order.

```ts
export const ENGINE_OWN_EVENTS: ReadonlySet<LayerEventName> = new Set<LayerEventName>(["model_fallback"]);
```

## errors.ts

### LayerErrorCode

Every code a layer diagnostic can carry. Codes are part of the layer API: removing one is a major version change.

```ts
export type LayerErrorCode =
	| "LAYER_MANIFEST_INVALID"
	| "LAYER_NAME_CONFLICT"
	| "LAYER_ENGINE_API_MISMATCH"
	| "LAYER_DEPENDENCY_MISSING"
	| "LAYER_DEPENDENCY_UNAVAILABLE"
	| "LAYER_DEPENDENCY_VERSION_MISMATCH"
	| "LAYER_DEPENDENCY_CYCLE"
	| "LAYER_LEVEL_VIOLATION"
	| "LAYER_UNTRUSTED"
	| "LAYER_LOAD_FAILED"
	| "LAYER_CONFLICT"
	| "LAYER_API_NOT_DECLARED"
	| "LAYER_SETTINGS_INVALID"
	| "LAYER_HANDLER_FAILED"
	| "LAYER_HANDLER_TIMEOUT"
	| "LAYER_UNHANDLED_REJECTION"
	| "LAYER_QUARANTINED"
	| "LAYER_INVALID_REGISTRATION"
	| "LAYER_MODEL_NOT_FOUND"
	| "LAYER_NO_SESSION"
	| "LAYER_LIMIT";
```

### LayerDiagnostic

One recorded problem of one layer. `layer` is the manifest name, or the folder path when no name could be read.

```ts
export interface LayerDiagnostic {
	layer: string;
	code: LayerErrorCode;
	message: string;
	/** Where it happened: "load", "hook:<event>", "tool:<name>", "command:<name>", "ui:<key>", "async", "manifest". */
	where: string;
	/** Milliseconds since the epoch. */
	at: number;
}
```

### LayerError

Where it happened: "load", "hook:<event>", "tool:<name>", "command:<name>", "ui:<key>", "async", "manifest". */ where: string; /** Milliseconds since the epoch. */ at: number; } /** An error the layer system throws to a layer or reports about one, always with a code.

```ts
export class LayerError extends Error {
	code: LayerErrorCode;
```

## manifest.ts

### LayerProduct

The product face a layer may declare: the command users run, the name shown, the settings folder.

```ts
export interface LayerProduct {
	/** Command name of the launcher the engine generates for this layer. */
	command: string;
	/** Name shown on screen and in event output when the engine was started through that launcher. */
	displayName: string;
	/** Settings folder name under the home directory (starts with a dot). */
	configDir: string;
}
```

### LayerManifest

Command name of the launcher the engine generates for this layer. */ command: string; /** Name shown on screen and in event output when the engine was started through that launcher. */ displayName: string; /** Settings folder name under the home directory (starts with a dot). */ configDir: string; } /** A checked layer manifest.

```ts
export interface LayerManifest {
	name: string;
	version: string;
	/** 1 = directly on the engine, 2 = on top of level 1. */
	level: number;
	/** Semver range of the layer API this layer was written for. */
	engine: string;
	/** Lower layers this layer needs: name to semver range of that layer's version. */
	requires: Readonly<Record<string, string>>;
	/** Entry file, relative to the layer folder. */
	main: string;
	product: LayerProduct | undefined;
}
```

### ManifestInvalidReason

1 = directly on the engine, 2 = on top of level 1. */ level: number; /** Semver range of the layer API this layer was written for. */ engine: string; /** Lower layers this layer needs: name to semver range of that layer's version. */ requires: Readonly<Record<string, string>>; /** Entry file, relative to the layer folder. */ main: string; product: LayerProduct | undefined; } /** Why a manifest was refused. Each reason is one row of the manifest rules.

```ts
export type ManifestInvalidReason =
	| "not_an_object"
	| "name_missing"
	| "name_format"
	| "version_invalid"
	| "level_not_integer"
	| "level_out_of_range"
	| "engine_missing"
	| "engine_invalid_range"
	| "requires_not_object"
	| "requires_invalid_range"
	| "requires_self"
	| "main_outside_folder"
	| "product_invalid"
	| "unknown_field";
```

### ManifestResult

Result of checking one manifest.

```ts
export type ManifestResult =
	| { kind: "ok"; manifest: LayerManifest }
	| { kind: "invalid"; reason: ManifestInvalidReason; message: string; name: string | undefined };
```

### isLayerName

Whether a name can identify a layer in manifests, paths, and namespaced keys.

```ts
export function isLayerName(name: string): boolean {
	return NAME_PATTERN.test(name) && name !== "engine";
}
```

### manifestText

Bounded printable text for diagnostics derived from untrusted manifests.

```ts
export function manifestText(text: string): string {
	return text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "?").slice(0, 80);
}
```

### parseLayerManifest

Checks raw manifest data. `maxLevel` is the highest level the engine's brand defines.

```ts
export function parseLayerManifest(raw: unknown, maxLevel: number): ManifestResult {
	if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
		return invalid("not_an_object", "the manifest must be a JSON object", undefined);
	}
	const data = raw as Record<string, unknown>;
	const name = typeof data.name === "string" ? data.name : undefined;
	if (name === undefined) return invalid("name_missing", "`name` is required and must be a string", undefined);
	if (!isLayerName(name)) {
		return invalid(
			"name_format",
			"`name` must be 2-40 characters: a-z, 0-9, '-', starting with a letter; engine is reserved",
			undefined,
		);
	}
	for (const key of Object.keys(data)) {
		if (!KNOWN_FIELDS.has(key)) return invalid("unknown_field", `unknown field \`${key}\``, name);
	}
	if (
		typeof data.version !== "string" ||
		valid(data.version) === null ||
		manifestText(data.version) !== data.version
	) {
		return invalid("version_invalid", "`version` must be a semver version such as 1.2.3", name);
	}
	if (typeof data.level !== "number" || !Number.isInteger(data.level)) {
		return invalid("level_not_integer", "`level` must be an integer", name);
	}
	if (data.level < 1 || data.level > maxLevel) {
		return invalid("level_out_of_range", `\`level\` must be between 1 and ${maxLevel}`, name);
	}
	if (typeof data.engine !== "string" || data.engine.trim() === "") {
		return invalid("engine_missing", "`engine` (a semver range of the layer API) is required", name);
	}
	if (validRange(data.engine) === null || manifestText(data.engine) !== data.engine) {
		return invalid("engine_invalid_range", "`engine` must be a semver range such as ^1.0.0", name);
	}
	const requires = parseRequires(data.requires, name);
	if (requires.kind === "invalid") return requires;
	const main = data.main === undefined ? DEFAULT_MAIN : data.main;
	if (typeof main !== "string" || !staysInside(main) || manifestText(main) !== main) {
		return invalid("main_outside_folder", "`main` must be a relative path inside the layer folder", name);
	}
	const product = parseProduct(data.product, name);
	if (product.kind === "invalid") return product;
	return {
		kind: "ok",
		manifest: {
			name,
			version: data.version,
			level: data.level,
			engine: data.engine,
			requires: requires.value,
			main,
			product: product.value,
		},
	};
}
```
