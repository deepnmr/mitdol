// Isolated in-process child sessions, scheduled in spawn order and recorded in the session ledger.

import { randomUUID } from "node:crypto";
import { realpathSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, parse, resolve, sep } from "node:path";
import { BRAND } from "../brand.generated.ts";
import type { AgentSession } from "../core/agent-session.ts";
import { AuthStorage } from "../core/auth-storage.ts";
import type { ExtensionAPI, ExtensionUIContext, ToolDefinition } from "../core/extensions/types.ts";
import { ModelRuntime } from "../core/model-runtime.ts";
import { DefaultResourceLoader } from "../core/resource-loader.ts";
import { createAgentSession } from "../core/sdk.ts";
import { type ReadonlySessionManager, SessionManager } from "../core/session-manager.ts";
import { SettingsManager } from "../core/settings-manager.ts";
import type {
	LayerChild,
	LayerChildOptions,
	LayerChildResult,
	LayerChildren,
	LayerModelRef,
	LayerRunState,
} from "./api-types.ts";
import { messageOf } from "./diagnostics.ts";
import { LayerError } from "./errors.ts";
import { createFallbackFeature, parseFallbackModels } from "./fallback.ts";
import type { HostServices, LayerFeature } from "./host-services.ts";
import { getParentTools } from "./parent-tool-check.ts";
import { createPermissionGate, setFinalToolCheck } from "./permissions.ts";
import { cleanForTerminal } from "./terminal-text.ts";

export interface ChildrenFeature extends LayerFeature<LayerChildren> {
	dispose(): Promise<void>;
	/** The host supplies definitions after its registration conflict and permission handling. */
	setLayerToolSource(source: () => readonly ToolDefinition[]): void;
}

interface ChildRun {
	child: LayerChild;
	layer: string;
	options: LayerChildOptions;
	explicitCwd: boolean;
	title: string;
	state: LayerRunState;
	text: string;
	model: LayerModelRef | undefined;
	controller: AbortController;
	listeners: Set<(text: string) => void>;
	steering: string[];
	session?: AgentSession;
	settlement?: Promise<void>;
	resolve(result: LayerChildResult): void;
}

/** What layer code running inside a child session needs to know about its models. */
export interface ChildModels {
	title: string;
	/** The providers whose key and definition the child received. */
	providers: ReadonlySet<string>;
	/** The child's own engine API: switches the child, not its parent. */
	setModel: ExtensionAPI["setModel"];
}

const childModels = new WeakMap<ReadonlySessionManager, ChildModels>();

/** The models view of a child session, or undefined when the session is not a child. */
export function getChildModels(session: ReadonlySessionManager): ChildModels | undefined {
	return childModels.get(session);
}

export function createChildrenFeature(host: HostServices): ChildrenFeature {
	const raw = host.settings.section("children");
	let limit = 4;
	// engine.json is an untrusted configuration boundary.
	if (raw !== undefined) {
		if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
			throw new LayerError("LAYER_SETTINGS_INVALID", "children must be an object");
		}
		const value = (raw as Record<string, unknown>).maxConcurrent;
		if (value !== undefined) {
			if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1 || value > 32) {
				throw new LayerError(
					"LAYER_SETTINGS_INVALID",
					"children.maxConcurrent must be a positive integer between 1 and 32",
				);
			}
			limit = value;
		}
	}
	let toolSource: () => readonly ToolDefinition[] = () => [];
	const runs = new Map<string, ChildRun>();
	const queue: ChildRun[] = [];
	let active = 0;
	let disposed = false;

	function change(run: ChildRun, state: LayerRunState): void {
		run.state = state;
		host.ledger().update(run.child.id, { state, data: { model: run.model, cwd: run.options.cwd } });
	}

	function pump(): void {
		while (!disposed && active < limit && queue.length > 0) {
			const run = queue.shift()!;
			if (run.state !== "queued") continue;
			active++;
			run.settlement = execute(run);
		}
	}

	async function execute(run: ChildRun): Promise<void> {
		let runtime: ModelRuntime | undefined;
		let errorText: string | undefined;
		let finalText = "";
		try {
			change(run, "running");
			const context = host.extensionContext();
			if (!context) throw new LayerError("LAYER_NO_SESSION", "Cannot start a child before session start");
			const ref = run.model;
			const model = ref ? context.modelRegistry.find(ref.provider, ref.id) : context.model;
			if (!model) throw new LayerError("LAYER_MODEL_NOT_FOUND", "Child model is not available");
			// The child gets the keys and definitions of its model's provider and of the fallback models' providers,
			// no other's. A fallback provider the parent does not know has nothing to hand over.
			const fallbackModels = parseFallbackModels(host.settings.section("fallbackModels")).models;
			const providers = new Set(
				[model, ...fallbackModels]
					.map((entry) => entry.provider)
					.filter((provider) => context.modelRegistry.getProvider(provider) !== undefined),
			);
			const credentials = AuthStorage.inMemory();
			for (const provider of providers) {
				const key = await context.modelRegistry.getApiKeyForProvider(provider);
				if (key) await credentials.modify(provider, async () => ({ type: "api_key", key }));
			}
			runtime = await ModelRuntime.create({ credentials, modelsPath: join(host.agentDir, "models.json") });
			for (const provider of providers) {
				const definition = context.modelRegistry.getProvider(provider);
				if (definition) runtime.registerNativeProvider(definition);
			}
			// The folder is where the child's tools run and what its permission rules are judged against: it must
			// be a real directory, and it is used by its real path.
			const cwd = realpathSync.native(run.options.cwd!);
			const directory = statSync(cwd);
			if (!directory.isDirectory())
				throw new LayerError("LAYER_INVALID_REGISTRATION", `Child cwd is not a directory: ${cwd}`);
			const root = realpathSync.native(context.cwd);
			const home = realpathSync.native(homedir());
			const temporary = realpathSync.native(tmpdir());
			const settingsFolders = [host.agentDir, join(home, BRAND.configDir, "agent")].map((folder) => {
				try {
					return realpathSync.native(folder);
				} catch {
					return resolve(folder);
				}
			});
			if (
				cwd === parse(cwd).root ||
				cwd === home ||
				cwd === temporary ||
				settingsFolders.some((folder) => cwd === folder || cwd.startsWith(folder + sep))
			)
				throw new LayerError(
					"LAYER_INVALID_REGISTRATION",
					`Child cwd refused: root, home, temporary root or agent settings folder: ${cwd}`,
				);
			if (!run.explicitCwd && cwd !== root && !cwd.startsWith(root.endsWith(sep) ? root : root + sep))
				throw new LayerError("LAYER_INVALID_REGISTRATION", "Child cwd outside the parent cwd must be explicit");
			if (process.getuid && directory.uid !== process.getuid())
				throw new LayerError(
					"LAYER_INVALID_REGISTRATION",
					`Child cwd refused: not owned by the current user: ${cwd}`,
				);
			if (cwd.startsWith(temporary + sep) && writableByOthers(cwd, directory, temporary))
				throw new LayerError("LAYER_INVALID_REGISTRATION", `Child cwd is group or world writable: ${cwd}`);
			const parentTools = getParentTools(context.sessionManager);
			const settingsManager = SettingsManager.inMemory({
				retry: { enabled: false },
				compaction: { enabled: false },
			});
			const sessionManager = SessionManager.inMemory(cwd);
			const loader = new DefaultResourceLoader({
				cwd,
				agentDir: host.agentDir,
				settingsManager,
				noExtensions: true,
				noSkills: true,
				noPromptTemplates: true,
				noThemes: true,
				noContextFiles: true,
				// An empty explicit source disables SYSTEM.md discovery without replacing the SDK's base prompt.
				systemPrompt: "",
				appendSystemPrompt: [],
				appendSystemPromptOverride: () => (run.options.instructions ? [run.options.instructions] : []),
				extensionFactories: [
					(api) => {
						childModels.set(sessionManager, {
							title: run.title,
							providers,
							setModel: (selected) => api.setModel(selected),
						});
						// The settings' fallback list works in the child too. Its switches are recorded in the child's own
						// session and in the result's model; an output record would read as a switch of the parent.
						createFallbackFeature({
							...host,
							pi: api,
							emitOutput: () => {},
							onSessionStart: (listener) =>
								api.on("session_start", (_event, childContext) => listener(childContext)),
							onSessionShutdown: (listener) => api.on("session_shutdown", () => listener()),
						});
						const gate = createPermissionGate(host);
						// Every call of the child, built-in or a layer tool handed to it, passes the same permission
						// rules and then the layers' own tool-call hooks, as a call in the parent session does.
						api.on("tool_call", async (event, childContext) => {
							const gateContext = { ...childContext, hasUI: context.hasUI };
							setFinalToolCheck(childContext.sessionManager, (final) => gate.recheck(final, gateContext));
							return (
								(await gate.check(event, gateContext)) ??
								(parentTools ? parentTools.check(event) : host.layerToolCall(event, gateContext))
							);
						});
					},
				],
			});
			await loader.reload();
			const selected = new Set(run.options.tools ?? []);
			const definitions = toolSource();
			const parentActive = new Set(host.pi.getActiveTools());
			for (const name of selected) {
				if (!definitions.some((tool) => tool.name === name)) {
					throw new LayerError("LAYER_INVALID_REGISTRATION", `Unknown child layer tool: ${name}`);
				}
				// A child gets no tool the parent has switched off.
				if (!parentActive.has(name)) {
					throw new LayerError(
						"LAYER_INVALID_REGISTRATION",
						`Child layer tool is not active in the parent: ${name}`,
					);
				}
			}
			const { session } = await createAgentSession({
				cwd,
				agentDir: host.agentDir,
				model,
				modelRuntime: runtime,
				settingsManager,
				resourceLoader: loader,
				sessionManager,
				customTools: parentTools ? definitions.filter((tool) => selected.has(tool.name)) : [],
				// Never more than the parent: its active tools that are not layer tools, plus the layer tools named.
				tools: parentTools
					? [
							...host.pi
								.getActiveTools()
								.filter(
									(name) =>
										!definitions.some((tool) => tool.name === name) &&
										!parentTools?.overrides().includes(name),
								),
							...selected,
						]
					: [],
			});
			run.session = session;
			if (run.controller.signal.aborted) return;
			const parentUI = context.ui;
			const dialogSignal = (signal?: AbortSignal) =>
				signal ? AbortSignal.any([signal, run.controller.signal]) : run.controller.signal;
			const inactiveMethods = new Set<string>();
			const inactive = (method: string) => {
				if (inactiveMethods.has(method)) return;
				inactiveMethods.add(method);
				host.report(
					run.layer,
					"LAYER_INVALID_REGISTRATION",
					`child:${run.child.id}:ui:${method}`,
					`Child ${run.title}: screen method ${method} is unavailable`,
				);
			};
			const ui: ExtensionUIContext = {
				notify: (message, type) => parentUI.notify(cleanForTerminal(`${run.title}: ${message}`, 8000), type),
				onTerminalInput: () => {
					inactive("onTerminalInput");
					return () => {};
				},
				setStatus: () => inactive("setStatus"),
				setWorkingMessage: () => inactive("setWorkingMessage"),
				setWorkingVisible: () => inactive("setWorkingVisible"),
				setWorkingIndicator: () => inactive("setWorkingIndicator"),
				setHiddenThinkingLabel: () => inactive("setHiddenThinkingLabel"),
				setWidget: () => inactive("setWidget"),
				setFooter: () => inactive("setFooter"),
				setHeader: () => inactive("setHeader"),
				setTitle: () => inactive("setTitle"),
				custom: async () => {
					inactive("custom");
					return undefined as never;
				},
				pasteToEditor: () => inactive("pasteToEditor"),
				setEditorText: () => inactive("setEditorText"),
				getEditorText: () => {
					inactive("getEditorText");
					return "";
				},
				editor: async () => {
					inactive("editor");
					return undefined;
				},
				addAutocompleteProvider: () => inactive("addAutocompleteProvider"),
				setEditorComponent: () => inactive("setEditorComponent"),
				getEditorComponent: () => {
					inactive("getEditorComponent");
					return undefined;
				},
				get theme() {
					inactive("theme");
					return parentUI.theme;
				},
				getAllThemes: () => {
					inactive("getAllThemes");
					return [];
				},
				getTheme: () => {
					inactive("getTheme");
					return undefined;
				},
				setTheme: () => {
					inactive("setTheme");
					return { success: false, error: "UI not available" };
				},
				getToolsExpanded: () => {
					inactive("getToolsExpanded");
					return false;
				},
				setToolsExpanded: () => inactive("setToolsExpanded"),
				select: async (title, options, opts) => {
					if (!context.hasUI) return undefined;
					const safe = options.map((option) => cleanForTerminal(option, 2000));
					if (new Set(safe).size !== safe.length)
						throw new LayerError(
							"LAYER_INVALID_REGISTRATION",
							"select options must remain distinct after cleaning",
						);
					const selected = await parentUI.select(cleanForTerminal(`${run.title}: ${title}`, 2000), safe, {
						...opts,
						signal: dialogSignal(opts?.signal),
					});
					return selected === undefined ? undefined : options[safe.indexOf(selected)];
				},
				confirm: (title, message, opts) =>
					context.hasUI
						? parentUI.confirm(
								cleanForTerminal(`${run.title}: ${title}`, 2000),
								cleanForTerminal(message, 8000),
								{
									...opts,
									signal: dialogSignal(opts?.signal),
								},
							)
						: Promise.resolve(false),
				input: (title, placeholder, opts) =>
					context.hasUI
						? parentUI.input(
								cleanForTerminal(`${run.title}: ${title}`, 2000),
								placeholder === undefined ? undefined : cleanForTerminal(placeholder, 2000),
								{
									...opts,
									signal: dialogSignal(opts?.signal),
								},
							)
						: Promise.resolve(undefined),
			};
			await session.bindExtensions({ uiContext: ui, mode: context.mode });
			if (run.controller.signal.aborted) return;
			session.subscribe((event) => {
				if (event.type !== "message_update" || event.assistantMessageEvent.type !== "text_delta") return;
				const delta = event.assistantMessageEvent.delta;
				run.text += delta;
				for (const listener of run.listeners) void host.call(run.layer, "child:onOutput", () => listener(delta));
			});
			await session.prompt(run.options.prompt, { expandPromptTemplates: false });
			while (!run.controller.signal.aborted && run.steering.length > 0) {
				await session.prompt(run.steering.shift()!, { expandPromptTemplates: false });
			}
			finalText = session.getLastAssistantText() ?? "";
			const last = session.messages.findLast((message) => message.role === "assistant");
			if (last?.role === "assistant") {
				run.model = { provider: last.provider, id: last.model };
				if (last.stopReason === "error") throw new Error(last.errorMessage ?? "Child provider failed");
			}
		} catch (error) {
			errorText = messageOf(error) || "Child failed";
			if (!run.controller.signal.aborted) host.report(run.layer, "LAYER_HANDLER_FAILED", "child", error);
		} finally {
			const state = run.controller.signal.aborted ? "cancelled" : errorText !== undefined ? "failed" : "completed";
			try {
				change(run, state);
			} catch (error) {
				host.report(run.layer, "LAYER_HANDLER_FAILED", "child:ledger", error);
			}
			run.listeners.clear();
			run.resolve({ id: run.child.id, state, text: finalText, error: errorText, model: run.model });
			active--;
			queueMicrotask(pump);
			try {
				run.session?.dispose();
			} catch (error) {
				host.report(run.layer, "LAYER_HANDLER_FAILED", "child:dispose", error);
			}
			try {
				await runtime?.dispose();
			} catch (error) {
				host.report(run.layer, "LAYER_HANDLER_FAILED", "child:dispose", error);
			}
		}
	}

	async function dispose(): Promise<void> {
		disposed = true;
		for (const run of runs.values()) run.child.cancel();
		await Promise.all([...runs.values()].map((run) => run.settlement));
	}

	return {
		setLayerToolSource: (source) => {
			toolSource = source;
		},
		dispose,
		forLayer: (layer) => ({
			spawn(options) {
				if (disposed) throw new LayerError("LAYER_NO_SESSION", "Children feature is disposed");
				const context = host.extensionContext();
				if (!context) throw new LayerError("LAYER_NO_SESSION", "Cannot spawn before session start");
				const id = randomUUID();
				let resolve!: ChildRun["resolve"];
				const result = new Promise<LayerChildResult>((done) => {
					resolve = done;
				});
				const child: LayerChild = {
					id,
					state: () => run.state,
					steer(text) {
						if (run.state !== "queued" && run.state !== "running") return;
						if (run.session?.isStreaming) {
							void run.session
								.steer(text)
								.catch((error) => host.report(layer.name, "LAYER_HANDLER_FAILED", "child:steer", error));
						} else run.steering.push(text);
					},
					cancel() {
						if (run.state !== "queued" && run.state !== "running") return;
						run.controller.abort();
						change(run, "cancelled");
						if (run.session) void run.session.abort();
						if (!run.settlement) {
							run.listeners.clear();
							resolve({ id, state: "cancelled", text: "", error: undefined, model: run.model });
						}
					},
					onOutput(listener) {
						run.listeners.add(listener);
						return () => run.listeners.delete(listener);
					},
					output: () => run.text,
					result: () => result,
				};
				const model =
					options.model ??
					(context.model ? { provider: context.model.provider, id: context.model.id } : undefined);
				const run: ChildRun = {
					child,
					layer: layer.name,
					options: { ...options, cwd: options.cwd ?? context.cwd },
					explicitCwd: options.cwd !== undefined,
					title: shortLabel(options.title ?? options.prompt),
					state: "queued",
					text: "",
					model,
					controller: new AbortController(),
					listeners: new Set(),
					steering: [],
					resolve,
				};
				host.ledger().add({
					id,
					kind: "child",
					layer: layer.name,
					title: run.title,
					state: "queued",
					data: { model, cwd: run.options.cwd },
				});
				runs.set(id, run);
				queue.push(run);
				queueMicrotask(pump);
				return child;
			},
			get: (id) => {
				const run = runs.get(id);
				return run?.layer === layer.name ? run.child : undefined;
			},
			list: () =>
				host
					.ledger()
					.list("child")
					.filter((record) => record.layer === layer.name)
					.map((record) => ({ id: record.id, title: record.title, state: record.state as LayerRunState })),
			limit: () => limit,
		}),
	};
}
/**
 * The label a child's dialogs carry on the parent's screen. It can come from a prompt the model wrote, so it is
 * one short line without control characters: it must not be able to push the real question out of sight.
 */
function shortLabel(text: string): string {
	const line = cleanForTerminal(text.replace(/[\r\n\t]/g, " "), 2000)
		.replace(/\s+/g, " ")
		.trim();
	return line.length <= 60 ? line : `${line.slice(0, 57)}...`;
}

/**
 * Whether others can change a child folder under the temporary root. A world-writable folder always counts. A
 * group-writable one, as a umask of 0002 makes them, does not when a folder of the same owner between the temporary
 * root and it is closed to group and others: nobody else can reach it. Never on Windows.
 */
function writableByOthers(cwd: string, directory: { mode: number; uid: number }, temporary: string): boolean {
	// Windows reports no such bits: access there is decided by the folder's access list, which is not read here.
	if (process.platform === "win32") return false;
	if ((directory.mode & 0o002) !== 0) return true;
	if ((directory.mode & 0o020) === 0) return false;
	for (let folder = dirname(cwd); folder.startsWith(temporary + sep); folder = dirname(folder)) {
		const above = statSync(folder);
		if (above.uid === directory.uid && (above.mode & 0o077) === 0) return false;
	}
	return true;
}
