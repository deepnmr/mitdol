// Builds what a layer sees of the running session and screen (`LayerContext`) from the engine's own context.
// Everything a layer calls goes through here, so no engine object leaves this file.

import { getSupportedThinkingLevels } from "@earendil-works/pi-ai";
import { truncateToWidth } from "@earendil-works/pi-tui";
import type { ExtensionAPI, ExtensionContext } from "../core/extensions/types.ts";
import type {
	LayerBranchMessage,
	LayerContext,
	LayerEntries,
	LayerEntry,
	LayerModelRef,
	LayerModels,
	LayerSession,
	LayerThinking,
	LayerUi,
} from "./api-types.ts";
import { getChildModels } from "./children.ts";
import { LayerError } from "./errors.ts";
import { isLayerName } from "./manifest.ts";
import { cleanForTerminal } from "./terminal-text.ts";

/** What the context builder needs from the host. */
export interface ContextHost {
	pi: ExtensionAPI;
	/** Runs a layer callback under the layer's error isolation; undefined when it failed. */
	guardSync<T>(layer: string, where: string, callback: () => T): T | undefined;
}

/** Engine-written record types are reserved for new layer writes; historical reads remain unrestricted. */
export const RESERVED_ENTRY_TYPES: readonly string[] = Object.freeze([
	"layer_job",
	"layer_wake",
	"layer_watch",
	"model_fallback",
	"codemode-store",
	"pi.bug-report",
	"pi.virtual-model-state",
	"pi.share",
]);

/** Prefix of the session entry type of a layer's own records: `layer:<name>:<type>`. */
export function layerEntryType(layer: string, type: string): string {
	if (layer !== "engine" && !isLayerName(layer)) throw new Error("invalid layer namespace");
	if (!/^[a-z0-9._:-]{1,64}$/.test(type))
		throw new LayerError(
			"LAYER_INVALID_REGISTRATION",
			"entry type must be 1-64 characters: a-z, 0-9, '.', '_', ':', '-'",
		);
	if (RESERVED_ENTRY_TYPES.includes(type))
		throw new LayerError("LAYER_INVALID_REGISTRATION", `entry type is reserved by the engine: ${type}`);
	return `layer:${layer}:${type}`;
}

/** The layer-facing view of one engine context, for one layer. */
export function createLayerContext(host: ContextHost, layer: string, context: ExtensionContext): LayerContext {
	if (layer !== "engine" && !isLayerName(layer)) throw new Error("invalid layer namespace");
	return {
		mode: context.mode,
		cwd: context.cwd,
		ui: createUi(host, layer, context),
		session: createSession(host, layer, context),
		signal: context.signal,
	};
}

function createUi(host: ContextHost, layer: string, context: ExtensionContext): LayerUi {
	const ui = context.ui;
	return {
		hasUI: context.hasUI,
		notify: (message, type) => ui.notify(cleanForTerminal(message, 8000), type),
		setStatus: (key, text) =>
			ui.setStatus(
				`${layer}:${cleanForTerminal(key, 200)}`,
				text === undefined ? undefined : cleanForTerminal(text, 2000),
			),
		setWidget: (key, content, options) => {
			const safeKey = cleanForTerminal(key, 200);
			const widgetKey = `${layer}:${safeKey}`;
			if (content === undefined) {
				ui.setWidget(widgetKey, undefined);
			} else if (typeof content === "function") {
				let failed = false;
				// The layer's draw function runs at every repaint, long after this call returned: a throw there
				// would reach the screen loop, so it is caught here and shown as one line.
				ui.setWidget(
					widgetKey,
					() => ({
						render: (width) =>
							host.guardSync(layer, `ui:${safeKey}`, () => {
								// Draw callbacks are a layer-code trust boundary, including their runtime return value.
								try {
									const lines: unknown = content(width);
									if (!Array.isArray(lines) || !Array.from(lines).every((line) => typeof line === "string"))
										throw new Error("widget draw must return an array of strings");
									const rendered = lines.map((line: string) => widgetLine(line, width));
									failed = false;
									return rendered;
								} catch (error) {
									if (failed) return undefined;
									failed = true;
									throw error;
								}
							}) ?? [widgetLine(`[${layer}: widget ${safeKey} failed]`, width)],
						invalidate: () => {},
					}),
					options,
				);
			} else {
				ui.setWidget(
					widgetKey,
					content.map((line) => widgetLine(line, 8000)),
					options,
				);
			}
		},
		setTitle: (title) => ui.setTitle(cleanForTerminal(title, 2000)),
		editorText: () => ui.getEditorText(),
		select: async (title, options) => {
			const safe = options.map((option) => cleanForTerminal(option, 2000));
			if (new Set(safe).size !== safe.length)
				throw new LayerError("LAYER_INVALID_REGISTRATION", "select options must remain distinct after cleaning");
			const selected = await ui.select(cleanForTerminal(title, 2000), safe);
			return selected === undefined ? undefined : options[safe.indexOf(selected)];
		},
		confirm: (title, message) => ui.confirm(cleanForTerminal(title, 2000), cleanForTerminal(message, 8000)),
		input: (title, placeholder) =>
			ui.input(
				cleanForTerminal(title, 2000),
				placeholder === undefined ? undefined : cleanForTerminal(placeholder, 2000),
			),
	};
}

function widgetLine(line: string, width: number): string {
	// Preserve SGR styling and OSC 8 links, the terminal text wrapper's formatting escapes; discard controls.
	const safe = line.replace(
		/\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|[\x00-\x1f\x7f-\x9f]/g,
		(sequence) =>
			(sequence.length <= 128 && /^\x1b\[[0-9;:]*m$/.test(sequence)) ||
			(sequence.length <= 2048 &&
				/^\x1b\]8;[^;\x00-\x1f\x7f-\x9f]*;(?:|(?:https?:\/\/|file:\/\/)[^\x00-\x1f\x7f-\x9f]*)(?:\x07|\x1b\\)$/.test(
					sequence,
				))
				? sequence
				: "",
	);
	// Formatting escapes were vetted above; clean ordinary text without stripping the vetted escapes.
	const cleaned = safe
		.split(/(\x1b\[[0-9;:]*m|\x1b\]8;[^\x07\x1b]*(?:\x07|\x1b\\))/)
		.map((part) => (part.startsWith("\x1b") ? part : cleanForTerminal(part, 8000).replace(/[\n\t]/g, "")))
		.join("");
	return truncateToWidth(cleaned, width, "");
}

function createSession(host: ContextHost, layer: string, context: ExtensionContext): LayerSession {
	const { pi } = host;
	const manager = context.sessionManager;
	return {
		id: () => manager.getSessionId(),
		file: () => manager.getSessionFile(),
		cwd: () => context.cwd,
		name: () => manager.getSessionName(),
		setName: (name) => {
			ownSession(context, "the name");
			// One line: the name is shown in lists and in the terminal title.
			const clean = cleanForTerminal(name, 200).replace(/\s+/g, " ").trim();
			if (clean === "") throw new LayerError("LAYER_INVALID_REGISTRATION", "a session name cannot be empty");
			pi.setSessionName(clean);
		},
		isIdle: () => context.isIdle(),
		abort: () => context.abort(),
		compact: () => context.compact(),
		sendUserMessage: (text, options) => pi.sendUserMessage(cleanForTerminal(text, 65536), options),
		sendMessage: (message, options) =>
			pi.sendMessage(
				{
					customType: layerEntryType(layer, message.type),
					content: cleanForTerminal(message.text, 65536),
					display: message.display ?? true,
					details: message.details,
				},
				options,
			),
		queued: () => {
			const prefix = `layer:${layer}:`;
			return context
				.getQueuedMessages()
				.flatMap((message) =>
					message.role === "custom" && message.customType.startsWith(prefix)
						? [{ type: message.customType.slice(prefix.length), details: message.details }]
						: [],
				);
		},
		messages: () => branchMessages(context),
		entries: createEntries(host, layer, context),
		model: createModels(host, context),
		thinking: createThinking(host, context),
		activeTools: () => pi.getActiveTools(),
		setActiveTools: (names) => pi.setActiveTools([...names]),
	};
}

/** The engine's setters reach the session the layer was mounted in, which is not the sub-session a hook may run for. */
function ownSession(context: ExtensionContext, what: string): void {
	if (getChildModels(context.sessionManager) !== undefined)
		throw new LayerError("LAYER_INVALID_REGISTRATION", `${what} of a sub-session cannot be changed`);
}

function createThinking(host: ContextHost, context: ExtensionContext): LayerThinking {
	const list = () => (context.model === undefined ? [] : getSupportedThinkingLevels(context.model));
	return {
		current: () => host.pi.getThinkingLevel(),
		list,
		set: (level) => {
			ownSession(context, "the thinking level");
			if (!list().includes(level))
				throw new LayerError("LAYER_INVALID_REGISTRATION", `the model does not support thinking level ${level}`);
			host.pi.setThinkingLevel(level);
		},
	};
}

function createEntries(host: ContextHost, layer: string, context: ExtensionContext): LayerEntries {
	const prefix = `layer:${layer}:`;
	return {
		append: (type, data) => host.pi.appendEntry(layerEntryType(layer, type), data),
		list: (type) => {
			const entries: LayerEntry[] = [];
			for (const entry of context.sessionManager.getBranch()) {
				// Saved session entries are an external-data boundary, not schema-checked declarations.
				if (entry.type !== "custom" || typeof entry.customType !== "string" || !entry.customType.startsWith(prefix))
					continue;
				const entryType = entry.customType.slice(prefix.length);
				if (type !== undefined && type !== entryType) continue;
				entries.push({ id: entry.id, type: entryType, data: entry.data, timestamp: entry.timestamp });
			}
			return entries;
		},
	};
}

function createModels(host: ContextHost, context: ExtensionContext): LayerModels {
	// Inside a sub-session the list and the switch concern that sub-session and the providers it received.
	const child = getChildModels(context.sessionManager);
	return {
		current: () =>
			context.model === undefined ? undefined : { provider: context.model.provider, id: context.model.id },
		list: () =>
			context.modelRegistry
				.getAvailable()
				.filter((model) => child === undefined || child.providers.has(model.provider))
				.map((model): LayerModelRef => ({ provider: model.provider, id: model.id })),
		set: async (model) => {
			if (child !== undefined && !child.providers.has(model.provider)) {
				throw new LayerError(
					"LAYER_MODEL_NOT_FOUND",
					`provider "${model.provider}" was not handed to the sub-session "${child.title}": it received only ${[...child.providers].join(", ")} (the providers of its own model and of fallbackModels)`,
				);
			}
			const found = context.modelRegistry.find(model.provider, model.id);
			if (found === undefined) {
				throw new LayerError("LAYER_MODEL_NOT_FOUND", `no model ${model.provider}/${model.id}`);
			}
			if (!(await (child ?? host.pi).setModel(found))) {
				throw new LayerError("LAYER_MODEL_NOT_FOUND", `model ${model.provider}/${model.id} has no credentials`);
			}
		},
	};
}

/** The branch's messages. Saved entries are external data: broken content reads as empty text, never as an error. */
function branchMessages(context: ExtensionContext): LayerBranchMessage[] {
	const messages: LayerBranchMessage[] = [];
	for (const entry of context.sessionManager.getBranch()) {
		if (entry.type === "custom_message") {
			messages.push({ role: "custom", text: textOfContent(entry.content), model: undefined });
		} else if (entry.type === "message") {
			const message = entry.message;
			if (typeof message !== "object" || message === null) continue;
			if (message.role === "assistant") {
				messages.push({
					role: "assistant",
					text: textOfContent(message.content),
					model: { provider: message.provider, id: message.model },
				});
			} else if (message.role === "user") {
				messages.push({ role: "user", text: textOfContent(message.content), model: undefined });
			} else if (message.role === "toolResult") {
				messages.push({ role: "toolResult", text: textOfContent(message.content), model: undefined });
			}
		}
	}
	return messages;
}

function textOfContent(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content
		.map((part: unknown) =>
			typeof part === "object" &&
			part !== null &&
			"type" in part &&
			part.type === "text" &&
			"text" in part &&
			typeof part.text === "string"
				? part.text
				: "",
		)
		.join("");
}
