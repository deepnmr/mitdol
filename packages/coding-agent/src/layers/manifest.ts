// The layer manifest (`layer.json`): what a layer declares about itself, and the check of that declaration.
// The manifest is file input, so every field is validated here; nothing after this file re-checks it.

import { isAbsolute, normalize, sep, win32 } from "node:path";
import { valid, validRange } from "semver";

/** The product face a layer may declare: the command users run, the name shown, the settings folder. */
export interface LayerProduct {
	/** Command name of the launcher the engine generates for this layer. */
	command: string;
	/** Name shown on screen and in event output when the engine was started through that launcher. */
	displayName: string;
	/** Settings folder name under the home directory (starts with a dot). */
	configDir: string;
}

/** A checked layer manifest. */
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

/** Why a manifest was refused. Each reason is one row of the manifest rules. */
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

/** Result of checking one manifest. */
export type ManifestResult =
	| { kind: "ok"; manifest: LayerManifest }
	| { kind: "invalid"; reason: ManifestInvalidReason; message: string; name: string | undefined };

const NAME_PATTERN = /^[a-z][a-z0-9-]{1,39}$/;
const COMMAND_PATTERN = /^[a-z][a-z0-9-]{0,39}$/;
const CONFIG_DIR_PATTERN = /^\.[a-z][a-z0-9-]{0,39}$/;
const KNOWN_FIELDS = new Set(["name", "version", "level", "engine", "requires", "main", "product", "description"]);
const DEFAULT_MAIN = "index.ts";

/** Whether a name can identify a layer in manifests, paths, and namespaced keys. */
export function isLayerName(name: string): boolean {
	return NAME_PATTERN.test(name) && name !== "engine";
}

/** Bounded printable text for diagnostics derived from untrusted manifests. */
export function manifestText(text: string): string {
	return text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "?").slice(0, 80);
}

/** Checks raw manifest data. `maxLevel` is the highest level the engine's brand defines. */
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

type Parsed<T> = { kind: "value"; value: T } | Extract<ManifestResult, { kind: "invalid" }>;

function parseRequires(raw: unknown, name: string): Parsed<Record<string, string>> {
	if (raw === undefined) return { kind: "value", value: {} };
	if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
		return invalid("requires_not_object", "`requires` must be an object of layer name to version range", name);
	}
	const requires: Record<string, string> = {};
	for (const [dependency, range] of Object.entries(raw)) {
		if (dependency === name) return invalid("requires_self", "a layer cannot require itself", name);
		if (
			typeof range !== "string" ||
			validRange(range) === null ||
			manifestText(range) !== range ||
			!isLayerName(dependency)
		) {
			return invalid("requires_invalid_range", `\`requires.${dependency}\` must be a semver range`, name);
		}
		requires[dependency] = range;
	}
	return { kind: "value", value: requires };
}

function parseProduct(raw: unknown, name: string): Parsed<LayerProduct | undefined> {
	if (raw === undefined) return { kind: "value", value: undefined };
	if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
		return invalid("product_invalid", "`product` must be an object", name);
	}
	const data = raw as Record<string, unknown>;
	const { command, displayName, configDir } = data;
	if (typeof command !== "string" || !COMMAND_PATTERN.test(command)) {
		return invalid("product_invalid", "`product.command` must be a-z, 0-9, '-', starting with a letter", name);
	}
	if (
		typeof displayName !== "string" ||
		displayName.trim() === "" ||
		displayName.length > 40 ||
		manifestText(displayName) !== displayName
	) {
		return invalid("product_invalid", "`product.displayName` must be 1-40 characters", name);
	}
	if (typeof configDir !== "string" || !CONFIG_DIR_PATTERN.test(configDir)) {
		return invalid("product_invalid", "`product.configDir` must look like .name (a-z, 0-9, '-')", name);
	}
	return { kind: "value", value: { command, displayName, configDir } };
}

/** True when a relative path does not leave its folder. */
function staysInside(path: string): boolean {
	if (path === "" || isAbsolute(path) || win32.isAbsolute(path) || /^[a-z]:/i.test(path)) return false;
	const normalized = normalize(path);
	const windows = win32.normalize(path);
	return normalized !== ".." && !normalized.startsWith(`..${sep}`) && windows !== ".." && !windows.startsWith("..\\");
}

function invalid(
	reason: ManifestInvalidReason,
	message: string,
	name: string | undefined,
): Extract<ManifestResult, { kind: "invalid" }> {
	return {
		kind: "invalid",
		reason,
		message: manifestText(message),
		name: name === undefined ? undefined : manifestText(name),
	};
}
