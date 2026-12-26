// A layer's own settings file and state folder. Each layer gets one folder under `layer-data` in the agent
// folder; nothing here lets a layer name another layer's folder.

import { randomUUID } from "node:crypto";
import {
	closeSync,
	constants,
	fchmodSync,
	fstatSync,
	lstatSync,
	mkdirSync,
	openSync,
	readSync,
	realpathSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { TSchema } from "typebox";
import { Compile } from "typebox/compile";
import type { LayerSettings } from "./api-types.ts";
import { LayerError } from "./errors.ts";
import { isLayerName } from "./manifest.ts";

/** Name of the folder inside the agent folder that holds every layer's data. */
export const LAYER_DATA_FOLDER = "layer-data";

/** The data folder of one layer. */
export function layerDataDir(agentDir: string, layer: string): string {
	if (!isLayerName(layer)) throw new LayerError("LAYER_SETTINGS_INVALID", "invalid layer name");
	return join(agentDir, LAYER_DATA_FOLDER, layer);
}

/** The settings view of one layer. */
export function createLayerSettings(agentDir: string, layer: string): LayerSettings {
	// A configured root may itself be a link. Pin it once; only links encountered below it are unexpected.
	mkdirSync(agentDir, { recursive: true, mode: 0o700 });
	const root = realpathSync(agentDir);
	const dir = layerDataDir(root, layer);
	const file = join(dir, "settings.json");
	const directories = [root, join(root, LAYER_DATA_FOLDER), dir];
	const checkDirectories = (paths: string[]) => {
		for (const path of paths) {
			const state = lstatSync(path, { throwIfNoEntry: false });
			if (!state) continue;
			if (
				!state.isDirectory() ||
				state.isSymbolicLink() ||
				(process.platform !== "win32" && state.uid !== process.getuid?.())
			)
				throw new LayerError("LAYER_SETTINGS_INVALID", "unsafe layer data directory");
			const fd = openSync(path, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
			try {
				const opened = fstatSync(fd);
				if (opened.dev !== state.dev || opened.ino !== state.ino)
					throw new LayerError("LAYER_SETTINGS_INVALID", "unsafe layer data directory changed while opening");
				if (process.platform !== "win32" && (opened.mode & 0o077) !== 0) fchmodSync(fd, 0o700);
			} finally {
				closeSync(fd);
			}
		}
	};
	checkDirectories([root]);
	let declared: { check: (value: unknown) => boolean; defaults: Record<string, unknown> } | undefined;

	const requireDeclared = () => {
		if (declared === undefined) {
			throw new LayerError("LAYER_SETTINGS_INVALID", "call settings.define(schema, defaults) during setup first");
		}
		return declared;
	};
	const stored = (): Record<string, unknown> => {
		checkDirectories(directories);
		const state = lstatSync(file, { throwIfNoEntry: false });
		if (!state) return {};
		if (
			!state.isFile() ||
			state.isSymbolicLink() ||
			state.nlink !== 1 ||
			(process.platform !== "win32" && state.uid !== process.getuid?.())
		)
			throw new LayerError("LAYER_SETTINGS_INVALID", `${file}: unsafe stored settings file`);
		try {
			const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
			let parsed: unknown;
			try {
				const opened = fstatSync(fd);
				if (!opened.isFile() || opened.dev !== state.dev || opened.ino !== state.ino || opened.size > 1_048_576)
					throw new Error("invalid file");
				const bytes = Buffer.alloc(1_048_577);
				let length = 0;
				while (length < bytes.length) {
					const count = readSync(fd, bytes, length, bytes.length - length, null);
					if (count === 0) break;
					length += count;
				}
				if (length > 1_048_576) throw new Error("invalid file");
				parsed = JSON.parse(bytes.toString("utf8", 0, length));
			} finally {
				closeSync(fd);
			}
			if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed))
				throw new Error("expected a JSON object");
			const { check, defaults } = requireDeclared();
			if (!check({ ...defaults, ...parsed })) throw new Error("stored values do not match the settings schema");
			return parsed as Record<string, unknown>;
		} catch {
			throw new LayerError("LAYER_SETTINGS_INVALID", `${file}: invalid stored settings`);
		}
	};

	return {
		define: (schema: TSchema, defaults) => {
			if (declared !== undefined)
				throw new LayerError("LAYER_SETTINGS_INVALID", "settings.define was already called");
			const compiled = Compile(schema);
			if (!compiled.Check(defaults)) {
				throw new LayerError("LAYER_SETTINGS_INVALID", "the defaults do not match the schema");
			}
			declared = { check: (value) => compiled.Check(value), defaults: { ...defaults } };
		},
		get: () => {
			const { defaults } = requireDeclared();
			return { ...defaults, ...stored() };
		},
		set: (patch) => {
			const { check, defaults } = requireDeclared();
			const next = { ...stored(), ...patch };
			if (!check({ ...defaults, ...next })) {
				throw new LayerError("LAYER_SETTINGS_INVALID", "the new values do not match the layer's settings schema");
			}
			let serialized: string;
			try {
				serialized = `${JSON.stringify(next, null, "\t")}\n`;
				const parsed: unknown = JSON.parse(serialized);
				if (
					Buffer.byteLength(serialized) > 1_048_576 ||
					typeof parsed !== "object" ||
					parsed === null ||
					Array.isArray(parsed) ||
					!check({ ...defaults, ...parsed })
				)
					throw new Error("invalid serialized settings");
			} catch {
				throw new LayerError("LAYER_SETTINGS_INVALID", "the new values cannot be stored as layer settings");
			}
			mkdirSync(dir, { recursive: true, mode: 0o700 });
			checkDirectories(directories);
			const temporary = `${file}.${randomUUID()}.tmp`;
			try {
				writeFileSync(temporary, serialized, { mode: 0o600, flag: "wx" });
				checkDirectories(directories);
				renameSync(temporary, file);
			} finally {
				rmSync(temporary, { force: true });
			}
		},
		path: () => file,
		stateDir: () => {
			const state = join(dir, "state");
			checkDirectories(directories);
			mkdirSync(state, { recursive: true, mode: 0o700 });
			checkDirectories([...directories, state]);
			return state;
		},
	};
}
