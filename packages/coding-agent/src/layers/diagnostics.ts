// The record of what went wrong with each layer in one session, and the rule that takes a layer that keeps
// failing out of the session (quarantine): its hooks are no longer called, the engine and other layers go on.

import type { LayerDiagnostic, LayerErrorCode } from "./errors.ts";
import { cleanForTerminal } from "./terminal-text.ts";

/** Codes that count as a failure of running layer code. Refusals (conflicts, manifest problems) do not. */
const FAILURE_CODES: ReadonlySet<LayerErrorCode> = new Set([
	"LAYER_HANDLER_FAILED",
	"LAYER_HANDLER_TIMEOUT",
	"LAYER_UNHANDLED_REJECTION",
]);

/** How many diagnostics a session keeps. */
const DIAGNOSTIC_LIMIT = 500;

/** Diagnostics of all layers of one session. */
export class LayerDiagnostics {
	private items: LayerDiagnostic[] = [];
	private failures = new Map<string, number>();
	private quarantined = new Set<string>();
	private quarantineAfter: number;
	private onRecord: (diagnostic: LayerDiagnostic) => void;

	constructor(quarantineAfter: number, onRecord: (diagnostic: LayerDiagnostic) => void) {
		this.quarantineAfter = quarantineAfter;
		this.onRecord = onRecord;
	}

	/**
	 * Records a problem without counting it. For failures that whoever talks to the session can cause at will: a
	 * tool the model calls with bad arguments, an RPC request, a command. If those counted, a model or a client
	 * could take a layer (for example one that guards tool calls) out of the session by making it fail on purpose.
	 */
	note(layer: string, code: LayerErrorCode, where: string, error: unknown): void {
		this.push({ layer, code, message: messageOf(error), where, at: Date.now() });
	}

	/**
	 * Records a problem. A failure of the layer's own event handlers (a hook that throws or times out, a promise
	 * it left unhandled) counts toward that layer's quarantine.
	 */
	report(layer: string, code: LayerErrorCode, where: string, error: unknown): void {
		this.push({ layer, code, message: messageOf(error), where, at: Date.now() });
		if (!FAILURE_CODES.has(code) || this.quarantined.has(layer)) return;
		const count = (this.failures.get(layer) ?? 0) + 1;
		this.failures.set(layer, count);
		if (count < this.quarantineAfter) return;
		this.quarantined.add(layer);
		this.push({
			layer,
			code: "LAYER_QUARANTINED",
			message: `${count} failures in this session; its hooks are no longer called`,
			where,
			at: Date.now(),
		});
	}

	isQuarantined(layer: string): boolean {
		return this.quarantined.has(layer);
	}

	/** All diagnostics in the order they were recorded, optionally of one layer. */
	list(layer?: string): LayerDiagnostic[] {
		return layer === undefined ? [...this.items] : this.items.filter((item) => item.layer === layer);
	}

	private push(diagnostic: LayerDiagnostic): void {
		diagnostic.message = cleanForTerminal(diagnostic.message, 2000);
		diagnostic.layer = cleanForTerminal(diagnostic.layer, 500);
		if (diagnostic.where !== undefined) diagnostic.where = cleanForTerminal(diagnostic.where, 500);
		// A session keeps the newest records only: a layer that fails on every event cannot grow this without end.
		if (this.items.length >= DIAGNOSTIC_LIMIT) this.items.shift();
		this.items.push(diagnostic);
		try {
			this.onRecord(diagnostic);
		} catch {
			// A closed output sink cannot interrupt isolation or discard the stored diagnostic.
		}
	}
}

/** The text of anything that was thrown. */
export function messageOf(error: unknown): string {
	try {
		const message: unknown = error instanceof Error ? error.message : String(error);
		return typeof message === "string" ? message : "Unknown error";
	} catch {
		return "Unknown error";
	}
}
