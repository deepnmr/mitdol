// The engine's own settings file (`engine.json` in the agent folder): layer folders, trust, limits, and the
// sections the engine features own (permissions, fallback models). Each feature checks its own section.

import { lstatSync, readFileSync } from "node:fs";
import { isAbsolute, join, win32 } from "node:path";

/** Settings of the layer system itself. */
export interface LayerSystemSettings {
	/** Layer folders to mount, besides the `layers` folder of the agent folder and the command line. */
	paths: readonly string[];
	/** Layer folders the user marked as trusted (absolute paths). */
	trusted: readonly string[];
	/** Longest time one layer hook may take, in milliseconds. 0 turns the limit off. */
	hookTimeoutMs: number;
	/** Number of failures in one session after which a layer's hooks are no longer called. */
	quarantineAfter: number;
	/**
	 * Names of layers the session must not work without (a layer that guards tool calls, for example). While one
	 * of them is not mounted or is quarantined, every tool call is refused.
	 */
	required: readonly string[];
}

/** The parsed engine settings. `section` returns the raw value of a feature's section for that feature to check. */
export interface EngineSettings {
	layers: LayerSystemSettings;
	section(name: string): unknown;
	/** Path the settings were read from, whether or not the file exists. */
	path: string;
	/** Why the file could not be used (the defaults apply then), or undefined. Shown by the layer status report. */
	problem: string | undefined;
}

/** File name of the engine settings inside the agent folder. */
export const ENGINE_SETTINGS_FILE = "engine.json";

const DEFAULT_HOOK_TIMEOUT_MS = 60_000;
const DEFAULT_QUARANTINE_AFTER = 5;

/** Absolute paths must identify a fixed root, including when checked on another platform. */
export function isFixedAbsolutePath(path: string): boolean {
	if (process.platform === "win32") {
		const root = win32.parse(path).root;
		return win32.isAbsolute(path) && root !== "\\" && root !== "/";
	}
	return isAbsolute(path) && !/^[a-z]:/i.test(path) && !path.startsWith("\\");
}

/** Reads the engine settings of an agent folder. A missing or unreadable file gives the defaults. */
export function loadEngineSettings(agentDir: string): EngineSettings {
	const path = join(agentDir, ENGINE_SETTINGS_FILE);
	const { raw, problem } = readJsonObject(path);
	const layersProblem =
		raw.layers !== undefined &&
		(!isRecord(raw.layers) ||
			(raw.layers.required !== undefined &&
				(!Array.isArray(raw.layers.required) ||
					!raw.layers.required.every((name) => typeof name === "string" && /^[a-z][a-z0-9-]{1,39}$/.test(name)))))
			? "layers must be an object and layers.required must be an array of layer names"
			: undefined;
	const layers = isRecord(raw.layers) ? raw.layers : {};
	// Folders named in the settings must be absolute: a relative entry would mean whatever folder sits at that
	// place under the directory the engine happens to be started in.
	const paths = stringList(layers.paths);
	const trusted = stringList(layers.trusted);
	const relative = [...paths, ...trusted].filter((entry) => !isFixedAbsolutePath(entry));
	const relativeProblem =
		relative.length === 0 ? undefined : `ignored layer folders that are not absolute paths: ${relative.join(", ")}`;
	return {
		layers: {
			paths: paths.filter(isFixedAbsolutePath),
			trusted: trusted.filter(isFixedAbsolutePath),
			hookTimeoutMs: Math.min(2_147_483_647, nonNegativeInteger(layers.hookTimeoutMs, DEFAULT_HOOK_TIMEOUT_MS)),
			quarantineAfter: Math.max(1, nonNegativeInteger(layers.quarantineAfter, DEFAULT_QUARANTINE_AFTER)),
			required: stringList(layers.required),
		},
		section: (name) =>
			name === "permissions" && (problem !== undefined || layersProblem !== undefined) ? null : raw[name],
		path,
		problem: problem ?? layersProblem ?? relativeProblem,
	};
}

/** A broken settings file must not stop the engine: the defaults apply and the reason is kept for the report. */
function readJsonObject(path: string): { raw: Record<string, unknown>; problem: string | undefined } {
	let text: string;
	try {
		text = readFileSync(path, "utf8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") {
			try {
				if (lstatSync(path, { throwIfNoEntry: false }) === undefined) return { raw: {}, problem: undefined };
			} catch {
				// An inaccessible path is not proof that the settings file is absent.
			}
		}
		return { raw: {}, problem: `the file cannot be read (${(error as NodeJS.ErrnoException).code ?? "error"})` };
	}
	try {
		const parsed: unknown = JSON.parse(text);
		if (isRecord(parsed)) return { raw: parsed, problem: undefined };
		return { raw: {}, problem: "the file is not a JSON object" };
	} catch (error) {
		return { raw: {}, problem: `the file is not valid JSON at ${jsonErrorPlace(text, error)}` };
	}
}

/** Where a JSON syntax error is, as "line L, column C", from the position the parser reports. */
function jsonErrorPlace(text: string, error: unknown): string {
	const message = error instanceof Error ? error.message : "";
	const stated = /line (\d+) column (\d+)/.exec(message);
	if (stated !== null) return `line ${stated[1]}, column ${stated[2]}`;
	const position = /position (\d+)/.exec(message);
	// A text that ends too early is reported without a position: the place is its end.
	const offset = position === null ? text.length : Number(position[1]);
	const before = text.slice(0, offset).split("\n");
	return `line ${before.length}, column ${(before.at(-1)?.length ?? 0) + 1}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringList(value: unknown): string[] {
	return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function nonNegativeInteger(value: unknown, fallback: number): number {
	return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : fallback;
}
