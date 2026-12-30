// A layer's product face: a layer may declare the command users run, the name shown, and its settings folder.
// The engine generates a launcher for it (`layer link`); a process started through that launcher shows the
// layer's name and keeps its files in the layer's folder. This file must not import `config.ts`, which reads it.

import { randomUUID } from "node:crypto";
import {
	existsSync,
	lstatSync,
	mkdirSync,
	readFileSync,
	realpathSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { delimiter, dirname, join, resolve } from "node:path";
import { BRAND } from "../brand.generated.ts";
import { type LayerManifest, parseLayerManifest } from "./manifest.ts";

/** Internal names of the variables a launcher sets (the public names carry the brand prefix instead of `PI`). */
const PRODUCT_LAYER_VARIABLE = "PI_PRODUCT_LAYER";
const PRODUCT_LAYERS_VARIABLE = "PI_PRODUCT_LAYERS";

/** The product face in effect for this process. */
export interface ProductFace {
	layer: string;
	version: string;
	command: string;
	displayName: string;
	configDir: string;
}

type ProductState = { kind: "none" } | { kind: "face"; face: ProductFace } | { kind: "problem"; message: string };

let state: ProductState | undefined;

/** The product face of the launching layer, or undefined when the engine was started directly. */
export function productFace(): ProductFace | undefined {
	const current = readState();
	return current.kind === "face" ? current.face : undefined;
}

/** Why the launching layer could not be used, or undefined. The engine refuses to start with a broken launcher. */
export function productProblem(): string | undefined {
	const current = readState();
	return current.kind === "problem" ? current.message : undefined;
}

/** Layer folders the launcher asked for (the product layer and the lower layers it needs). */
export function productLayerPaths(): string[] {
	return (process.env[PRODUCT_LAYERS_VARIABLE] ?? "").split(delimiter).filter((path) => path !== "");
}

/** What `--version` prints: the engine version, or the layer's product name and version with the engine's after it. */
export function versionLine(): string {
	const face = productFace();
	return face === undefined
		? BRAND.version
		: `${face.displayName} ${face.version} (${BRAND.displayName} ${BRAND.version})`;
}

function readState(): ProductState {
	if (state !== undefined) return state;
	const dir = process.env[PRODUCT_LAYER_VARIABLE];
	if (dir === undefined || dir === "") {
		state = { kind: "none" };
		return state;
	}
	const read = readLayerManifest(dir);
	if (read.kind === "problem") state = read;
	else if (read.manifest.product === undefined)
		state = { kind: "problem", message: `layer ${read.manifest.name} declares no product` };
	else
		state = {
			kind: "face",
			face: { layer: read.manifest.name, version: read.manifest.version, ...read.manifest.product },
		};
	return state;
}

/** Reads and checks the manifest of a layer folder. */
export function readLayerManifest(
	dir: string,
): { kind: "manifest"; manifest: LayerManifest } | { kind: "problem"; message: string } {
	const file = join(dir, "layer.json");
	if (!existsSync(file)) return { kind: "problem", message: `${file} does not exist` };
	let raw: unknown;
	try {
		raw = JSON.parse(readFileSync(file, "utf8"));
	} catch (error) {
		return { kind: "problem", message: `${file}: ${error instanceof Error ? error.message : String(error)}` };
	}
	const parsed = parseLayerManifest(raw, BRAND.levels.length - 1);
	if (parsed.kind === "invalid") return { kind: "problem", message: `${file}: ${parsed.reason}: ${parsed.message}` };
	return { kind: "manifest", manifest: parsed.manifest };
}

/** What `writeLauncher` needs to know about the running engine. */
export interface LauncherEngine {
	/** The runtime binary (`process.execPath`). */
	execPath: string;
	/** Runtime arguments that must precede the entry file (`process.execArgv`). */
	execArgv: readonly string[];
	/** The engine's command line entry file. */
	entry: string;
}

/**
 * Writes the launcher of a layer's product command into `binDir` and returns its path. `lowerLayers` are the
 * folders of the layers it requires. The launcher is a POSIX shell script with
 * every path single-quoted, or on Windows a batch file `<command>.cmd`.
 */
export function writeLauncher(
	layerDir: string,
	lowerLayers: readonly string[],
	binDir: string,
	engine: LauncherEngine,
	force = false,
): string {
	const read = readLayerManifest(layerDir);
	if (read.kind === "problem") throw new Error(read.message);
	const { manifest } = read;
	if (manifest.product === undefined) throw new Error(`layer ${manifest.name} declares no product`);
	const product = realpathSync(layerDir);
	const all = [...lowerLayers.map((dir) => realpathSync(dir)), product];
	if (all.some((dir) => dir.includes(delimiter))) throw new Error(`layer folders cannot contain '${delimiter}'`);
	const prefix = BRAND.envPrefix;
	// Freeze the runtime and entry that created this launcher, never debugging or preload options.
	// Source entrypoints need strip-types; all other runtime flags are invocation-local.
	const runtimeFlags = engine.execArgv.filter((arg) => arg === "--experimental-strip-types");
	const words = [realpathSync(engine.execPath), ...runtimeFlags, resolve(engine.entry)];
	const windows = process.platform === "win32";
	const marker = windows ? ":: engine-layer-launcher-v1" : "# engine-layer-launcher-v1";
	const note = `Generated by \`${BRAND.command} layer link\` for layer ${manifest.name} ${manifest.version}. Do not edit: run the command again.`;
	const script = windows
		? [
				"@echo off",
				marker,
				`:: ${note.replaceAll("%", "%%")}`,
				"setlocal DisableDelayedExpansion",
				// cmd reads a batch file in the console code page; the paths below are written as UTF-8.
				...([...words, ...all].some((word) => /[^\x00-\x7f]/.test(word)) ? ["chcp 65001 >nul"] : []),
				`set "${prefix}_PRODUCT_LAYER=${batchText(product)}"`,
				`set "${prefix}_PRODUCT_LAYERS=${batchText(all.join(delimiter))}"`,
				// One line: `layer link` may write this file anew while cmd is in it, and cmd reads on at the old place.
				// "call" reads %errorlevel% after the program has ended; without it the line is expanded before.
				`${words.map((word) => `"${batchText(word)}"`).join(" ")} %* & call exit /b %%errorlevel%%`,
				"",
			].join("\r\n")
		: [
				"#!/bin/sh",
				marker,
				`# ${note}`,
				`${prefix}_PRODUCT_LAYER=${shellQuote(product)} ${prefix}_PRODUCT_LAYERS=${shellQuote(all.join(delimiter))} exec ${words.map(shellQuote).join(" ")} "$@"`,
				"",
			].join("\n");
	if (lstatSync(binDir, { throwIfNoEntry: false })?.isSymbolicLink())
		throw new Error("launcher folder cannot be a symbolic link");
	let ancestor = resolve(binDir);
	while (!existsSync(ancestor)) ancestor = dirname(ancestor);
	if (realpathSync(ancestor) !== ancestor) throw new Error("launcher folder cannot contain symbolic links");
	mkdirSync(binDir, { recursive: true });
	const realBinDir = realpathSync(binDir);
	if (realBinDir !== resolve(binDir)) throw new Error("launcher folder cannot contain symbolic links");
	const path = join(realBinDir, windows ? `${manifest.product.command}.cmd` : manifest.product.command);
	const existing = lstatSync(path, { throwIfNoEntry: false });
	if (existing?.isSymbolicLink()) throw new Error("launcher target cannot be a symbolic link");
	if (
		existing &&
		(!existing.isFile() ||
			(!force &&
				!readFileSync(path, "utf8")
					.split(windows ? "\r\n" : "\n")
					.includes(marker)))
	)
		throw new Error(`refusing to replace ${path}; remove the file or use --force`);
	const temporary = join(realBinDir, `.launcher-${randomUUID()}`);
	try {
		writeFileSync(temporary, script, { mode: 0o700, flag: "wx" });
		renameSync(temporary, path);
	} finally {
		rmSync(temporary, { force: true });
	}
	return path;
}

/** A path as it stands inside double quotes of a batch file: a percent sign is doubled, a quote or line break cannot be written. */
function batchText(word: string): string {
	if (/["\r\n]/.test(word))
		throw new Error(`a path with a quote or a line break cannot be written into a batch file: ${word}`);
	return word.replaceAll("%", "%%");
}

/** Quotes one word for a POSIX shell. */
function shellQuote(word: string): string {
	return `'${word.replaceAll("'", `'\\''`)}'`;
}
