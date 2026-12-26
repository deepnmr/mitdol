// Finds layer folders and reads their manifests. A folder counts as a layer when it holds `layer.json`.

import {
	closeSync,
	constants,
	existsSync,
	fstatSync,
	lstatSync,
	openSync,
	readdirSync,
	readSync,
	realpathSync,
} from "node:fs";
import { delimiter, isAbsolute, join, relative, resolve, sep } from "node:path";
import { BRAND } from "../brand.generated.ts";
import { messageOf } from "./diagnostics.ts";
import { isFixedAbsolutePath } from "./engine-settings.ts";
import { type ManifestInvalidReason, parseLayerManifest } from "./manifest.ts";
import { productLayerPaths } from "./product.ts";
import type { LayerCandidate } from "./resolve.ts";

/** File name of a layer's manifest. */
export const LAYER_MANIFEST_FILE = "layer.json";

/** Command line flags of the layer host: folders to mount, and trusting the folders given on the command line. */
export const LAYER_FLAG = "layer";
export const TRUST_LAYER_FLAG = "trust-layer";

/** Name of the folder inside the agent folder that holds installed layers. */
export const LAYERS_FOLDER = "layers";

/** A folder that should have been a layer but could not be read as one. */
export interface UnreadableLayer {
	source: string;
	name: string | undefined;
	reason: ManifestInvalidReason | "manifest_unreadable" | "folder_missing";
	message: string;
}

/** Where to look for layers. */
export interface LayerSources {
	agentDir: string;
	/** Folders from the engine settings. */
	settingsPaths: readonly string[];
	/** Folders from the command line (`--layer a:b`), relative ones against `cwd`. */
	flagPaths: readonly string[];
	/**
	 * The launcher's folders among `flagPaths` (default: the launcher variable). They count as trusted, so only
	 * absolute ones are used: a relative one would load whatever the start folder holds.
	 */
	launcherPaths?: readonly string[];
	cwd: string;
}

/**
 * The layer folders and the trust flag of a command line (`--layer a:b`, `--layer=a:b`, `--trust-layer`).
 * Read from the arguments directly: the engine hands flag values to extensions only after they are loaded,
 * and the layers must be known while loading.
 */
export function readLayerFlags(
	argv: readonly string[],
	flag: string,
	trustFlag: string,
): { paths: string[]; trust: boolean } {
	const paths: string[] = [];
	let trust = false;
	// These engine options consume their next token even when it looks like another option (args.ts).
	const requiredValue = new Set([
		"--mode",
		"--provider",
		"--model",
		"--api-key",
		"--system-prompt",
		"--append-system-prompt",
		"--name",
		"-n",
		"--session",
		"--session-id",
		"--fork",
		"--session-dir",
		"--agent-dir",
		"--models",
		"--tools",
		"-t",
		"--exclude-tools",
		"-xt",
		"--thinking",
		"--export",
		"--extension",
		"-e",
		"--skill",
		"--prompt-template",
		"--theme",
	]);
	const booleanOptions = new Set([
		"--help",
		"-h",
		"--version",
		"-v",
		"--continue",
		"-c",
		"--resume",
		"-r",
		"--no-session",
		"--no-tools",
		"-nt",
		"--no-builtin-tools",
		"-nbt",
		"--no-extensions",
		"-ne",
		"--no-mcp",
		"--no-skills",
		"-ns",
		"--no-prompt-templates",
		"-np",
		"--no-themes",
		"--no-context-files",
		"-nc",
		"--verbose",
		"--approve",
		"-a",
		"--no-approve",
		"-na",
		"--offline",
	]);
	for (let index = 0; index < argv.length; index++) {
		const argument = argv[index];
		if (argument === "--") break;
		if (argument === `--${flag}`) {
			const value = argv[index + 1];
			if (value !== undefined && !value.startsWith("-") && !value.startsWith("@")) {
				paths.push(...value.split(delimiter).filter(Boolean));
				index++;
			}
		} else if (argument.startsWith(`--${flag}=`)) {
			paths.push(
				...argument
					.slice(flag.length + 3)
					.split(delimiter)
					.filter(Boolean),
			);
		} else if (argument === `--${trustFlag}`) trust = true;
		else if (requiredValue.has(argument)) index++;
		else if (!booleanOptions.has(argument)) {
			const next = argv[index + 1];
			const optionalValue =
				argument === "-p" || argument === "--print" || (argument.startsWith("--") && !argument.includes("="));
			if (
				optionalValue &&
				next !== undefined &&
				!next.startsWith("@") &&
				(!next.startsWith("-") || ((argument === "-p" || argument === "--print") && next.startsWith("---")))
			)
				index++;
		}
	}
	return { paths, trust };
}

/** Every layer folder of the sources, each once (by real path), with its checked manifest or the reason it has none. */
export function discoverLayers(
	sources: LayerSources,
	maxLevel: number,
): { candidates: LayerCandidate[]; unreadable: UnreadableLayer[] } {
	/** Real path of each layer folder with the priority of its most trusted source (`LayerCandidate.sourcePriority`). */
	const folders = new Map<string, number>();
	const unreadable: UnreadableLayer[] = [];
	// One source that cannot be read is reported and leaves the others alone.
	const unreadableSource = (source: string, error: unknown) =>
		unreadable.push({ source, name: undefined, reason: "manifest_unreadable", message: messageOf(error) });
	const addFolder = (folder: string, priority: number) => {
		try {
			const path = realpathSync(folder);
			folders.set(path, Math.min(priority, folders.get(path) ?? priority));
		} catch (error) {
			unreadableSource(folder, error);
		}
	};
	const installed = join(sources.agentDir, LAYERS_FOLDER);
	if (existsSync(installed)) {
		try {
			for (const name of readdirSync(installed)) {
				const folder = join(installed, name);
				if (existsSync(join(folder, LAYER_MANIFEST_FILE))) addFolder(folder, 0);
			}
		} catch (error) {
			unreadableSource(installed, error);
		}
	}
	for (const path of sources.settingsPaths) {
		if (!isFixedAbsolutePath(path))
			unreadable.push({
				source: path,
				name: undefined,
				reason: "folder_missing",
				message: "settings path is not absolute on this platform",
			});
	}
	const launcherPaths = new Set<string>();
	const flagPaths = [...sources.flagPaths];
	for (const path of sources.launcherPaths ?? productLayerPaths()) {
		if (isFixedAbsolutePath(path)) {
			launcherPaths.add(path);
			continue;
		}
		// One entry only: the same relative path may also stand on the command line, where it is allowed.
		const index = flagPaths.lastIndexOf(path);
		if (index !== -1) flagPaths.splice(index, 1);
		unreadable.push({
			source: path,
			name: undefined,
			reason: "folder_missing",
			message: `${BRAND.envPrefix}_PRODUCT_LAYERS entry is not an absolute path on this platform`,
		});
	}
	for (const [path, priority] of [
		...sources.settingsPaths.filter(isFixedAbsolutePath).map((path) => [path, 1] as const),
		...flagPaths.map((path) => [path, launcherPaths.has(path) ? 2 : 3] as const),
	]) {
		const folder = isAbsolute(path) ? path : resolve(sources.cwd, path);
		if (existsSync(folder)) addFolder(folder, priority);
		else
			unreadable.push({
				source: folder,
				name: undefined,
				reason: "folder_missing",
				message: "the folder does not exist",
			});
	}

	const candidates: LayerCandidate[] = [];
	for (const [source, sourcePriority] of folders) {
		const read = readManifestFile(join(source, LAYER_MANIFEST_FILE));
		if (read.kind === "unreadable") {
			unreadable.push({ source, name: undefined, reason: "manifest_unreadable", message: read.message });
			continue;
		}
		const parsed = parseLayerManifest(read.data, maxLevel);
		if (parsed.kind === "ok") {
			try {
				const entry = resolve(source, parsed.manifest.main);
				let component = source;
				for (const part of relative(source, entry).split(sep)) {
					component = join(component, part);
					if (lstatSync(component, { throwIfNoEntry: false })?.isSymbolicLink()) {
						const target = realpathSync(component);
						if (target !== source && !target.startsWith(source + sep))
							throw new Error("entry component resolves outside the layer folder");
					}
				}
				if (!existsSync(entry)) {
					unreadable.push({
						source,
						name: parsed.manifest.name,
						reason: "main_outside_folder",
						message: "entry file does not exist or is a broken symbolic link",
					});
					continue;
				}
				if (existsSync(entry)) {
					const target = relative(realpathSync(source), realpathSync(entry));
					if (isAbsolute(target) || target === ".." || target.startsWith(`..${sep}`)) {
						unreadable.push({
							source,
							name: parsed.manifest.name,
							reason: "main_outside_folder",
							message: "entry file resolves outside the layer folder",
						});
						continue;
					}
				}
				candidates.push({ manifest: parsed.manifest, source, sourcePriority });
			} catch {
				unreadable.push({
					source,
					name: parsed.manifest.name,
					reason: "main_outside_folder",
					message: "entry path is a broken symbolic link or could not be safely resolved inside the layer folder",
				});
			}
		} else unreadable.push({ source, name: parsed.name, reason: parsed.reason, message: parsed.message });
	}
	return { candidates, unreadable };
}

function readManifestFile(path: string): { kind: "data"; data: unknown } | { kind: "unreadable"; message: string } {
	let descriptor: number | undefined;
	try {
		const initial = lstatSync(path);
		if (!initial.isFile() || initial.size > 65536)
			return { kind: "unreadable", message: "manifest must be a regular file of at most 64 KB" };
		descriptor = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
		const opened = fstatSync(descriptor);
		if (!opened.isFile() || opened.size > 65536 || opened.dev !== initial.dev || opened.ino !== initial.ino)
			return { kind: "unreadable", message: "manifest changed while opening" };
		const buffer = Buffer.alloc(65537);
		let count = 0;
		while (count < buffer.length) {
			const read = readSync(descriptor, buffer, count, buffer.length - count, null);
			if (read === 0) break;
			count += read;
		}
		if (count > 65536) return { kind: "unreadable", message: "manifest exceeds 64 KB" };
		const text = buffer.toString("utf8", 0, count);
		return { kind: "data", data: JSON.parse(text) };
	} catch {
		return { kind: "unreadable", message: "manifest could not be read as JSON" };
	} finally {
		if (descriptor !== undefined) closeSync(descriptor);
	}
}
