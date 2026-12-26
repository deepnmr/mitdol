// Error codes and diagnostics of the layer system: every way a layer can be refused or can fail, as data.

/** Every code a layer diagnostic can carry. Codes are part of the layer API: removing one is a major version change. */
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

/** One recorded problem of one layer. `layer` is the manifest name, or the folder path when no name could be read. */
export interface LayerDiagnostic {
	layer: string;
	code: LayerErrorCode;
	message: string;
	/** Where it happened: "load", "hook:<event>", "tool:<name>", "command:<name>", "ui:<key>", "async", "manifest". */
	where: string;
	/** Milliseconds since the epoch. */
	at: number;
}

/** An error the layer system throws to a layer or reports about one, always with a code. */
export class LayerError extends Error {
	code: LayerErrorCode;

	constructor(code: LayerErrorCode, message: string) {
		super(message);
		this.name = "LayerError";
		this.code = code;
	}
}
