// What the layer host gives the engine features built on it (child sessions, jobs, wake, watches, opened
// sessions, permissions). Features get engine objects here; layers never see this file's types.

import type { ExtensionAPI, ExtensionContext, ToolCallEvent, ToolCallEventResult } from "../core/extensions/types.ts";
import type { LayerContext, LayerSelf } from "./api-types.ts";
import type { EngineSettings } from "./engine-settings.ts";
import type { LayerErrorCode } from "./errors.ts";
import type { Ledger } from "./ledger.ts";

/** One record of the layer output stream (JSON and RPC modes print it as one line). */
export interface LayerOutputRecord {
	type: string;
	[key: string]: unknown;
}

/** Host-wide services for engine features. One instance per session. */
export interface HostServices {
	/** The engine's extension API. For features only: never hand it, or anything reachable from it, to a layer. */
	pi: ExtensionAPI;
	agentDir: string;
	settings: EngineSettings;
	/** Every layer folder named or mounted in this session, including launcher and command-line folders. */
	protectedLayerPaths?(): readonly string[];
	/** True when a layer approves shell calls the permission rules would ask about. */
	approvesShell?(): Promise<boolean>;
	/** The session's ledger. Throws `LAYER_NO_SESSION` before the session started. */
	ledger(): Ledger;
	/**
	 * Runs the layers' own `tool_call` hooks on a call that did not pass through the session's handler chain (a
	 * child session's call), in mount order; the first block wins. A quarantined layer's hook blocks.
	 */
	layerToolCall(event: ToolCallEvent, context: ExtensionContext): Promise<ToolCallEventResult | undefined>;
	/** True when a layer of this name is mounted in this session. */
	isMounted(layer: string): boolean;
	/** The engine context of the running session, undefined before it started. */
	extensionContext(): ExtensionContext | undefined;
	/** The layer-facing context of the running session. Throws `LAYER_NO_SESSION` before it started. */
	layerContext(): LayerContext;
	/** Records a problem of a layer. Counts toward its quarantine. */
	report(layer: string, code: LayerErrorCode, where: string, error: unknown): void;
	/**
	 * Runs a callback that belongs to a layer. A throw or rejection is reported for that layer and gives
	 * undefined; a quarantined layer's callback is not run and gives undefined.
	 */
	call<T>(layer: string, where: string, callback: () => Promise<T> | T): Promise<T | undefined>;
	/** Runs `listener` when the session starts (and at once when it already has). */
	onSessionStart(listener: (context: ExtensionContext) => Promise<void> | void): void;
	/** Runs `listener` when the session shuts down. Listeners run in reverse order of registration. */
	onSessionShutdown(listener: () => Promise<void> | void): void;
	/** Writes one record into the layer output stream. */
	emitOutput(record: LayerOutputRecord): void;
}

/** A feature that hands each layer its own view. */
export interface LayerFeature<View> {
	forLayer(layer: LayerSelf): View;
}
