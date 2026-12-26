// Detached engine sessions and their durable registry.
import { type ChildProcess, spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
	closeSync,
	constants,
	existsSync,
	type FSWatcher,
	fstatSync,
	lstatSync,
	mkdirSync,
	openSync,
	readSync,
	renameSync,
	rmSync,
	watch,
	writeFileSync,
} from "node:fs";
import { delimiter, dirname, join, resolve } from "node:path";
import type { Writable } from "node:stream";
import { BRAND } from "../brand.generated.ts";
import { clearEngineVariable } from "../brand-vars.ts";
import { getPackageDir, isBunBinary } from "../config.ts";
import type { LayerOpenedSession, LayerOpenedState, LayerSessions } from "./api-types.ts";
import { LAYER_FLAG, readLayerFlags, TRUST_LAYER_FLAG } from "./discover.ts";
import { LayerError } from "./errors.ts";
import type { HostServices, LayerFeature } from "./host-services.ts";
import { processIsAlive } from "./ledger.ts";
import { ENGINE_OWNER } from "./registry.ts";

/** Resolve this engine's entry in a source checkout or installed package. */
export function defaultSpawnTarget(): string {
	const packageDir = getPackageDir();
	const entry = process.argv[1];
	if (entry && resolve(entry).startsWith(`${packageDir}/`) && /(?:^|\/)cli\.(?:ts|js)$/.test(entry))
		return resolve(entry);
	return existsSync(join(packageDir, "src", "cli.ts"))
		? join(packageDir, "src", "cli.ts")
		: join(packageDir, "dist", "cli.js");
}

/** Reads a claim file. It is written by another process: anything but the expected shape counts as no claim. */
function readClaim(path: string): { result: string; token: string | undefined } | undefined {
	try {
		const text = readBounded(path, 65536);
		const data: unknown = JSON.parse(text);
		if (typeof data !== "object" || data === null) return undefined;
		const { result, token } = data as Record<string, unknown>;
		if (typeof result !== "string") return undefined;
		return { result, token: typeof token === "string" ? token : undefined };
	} catch {
		// A claim being written right now is read again at the next change of the folder.
		return undefined;
	}
}

/** The layer flags of this process's own command line, to pass on to a session it opens. */
function inheritedLayerFlags(): string[] {
	const flags = readLayerFlags(process.argv.slice(2), LAYER_FLAG, TRUST_LAYER_FLAG);
	if (flags.paths.length === 0) return [];
	const paths = flags.paths.map((path) => resolve(path));
	if (paths.some((path) => path.includes(delimiter)))
		throw new LayerError(
			"LAYER_INVALID_REGISTRATION",
			"inherited layer path contains the path-list delimiter; pass an absolute --layer path without the path-list delimiter instead of a relative path",
		);
	return [`--${LAYER_FLAG}`, paths.join(delimiter), ...(flags.trust ? [`--${TRUST_LAYER_FLAG}`] : [])];
}

/** Creates the registry. Opened processes deliberately outlive its disposal. */
export function createSessionsFeature(
	host: HostServices,
	options: { spawnTarget?: string } = {},
): LayerFeature<LayerSessions> & { start(): void; dispose(): Promise<void> } {
	const openedDirectory = process.env[`${BRAND.envPrefix}_OPENED_SESSION`];
	const tokenDescriptor = process.env[`${BRAND.envPrefix}_OPENED_SESSION_TOKEN_FD`];
	clearEngineVariable("OPENED_SESSION");
	clearEngineVariable("OPENED_SESSION_TOKEN");
	clearEngineVariable("OPENED_SESSION_TOKEN_FD");
	let openedToken: string | undefined;
	if (openedDirectory) {
		try {
			const fd = Number(tokenDescriptor);
			if (!Number.isSafeInteger(fd) || fd < 3) throw new Error("missing opened-session token pipe");
			const state = fstatSync(fd);
			if (!state.isFIFO() && !state.isSocket()) throw Error("invalid opened-session token pipe");
			try {
				const bytes = Buffer.alloc(129);
				let count = 0;
				while (count < bytes.length) {
					const size = readSync(fd, bytes, count, bytes.length - count, null);
					if (size === 0) break;
					count += size;
					if (bytes[count - 1] === 10) break;
				}
				const token = bytes.toString("utf8", 0, count);
				if (!/^[A-Za-z0-9-]{1,128}\n$/.test(token)) throw new Error("invalid opened-session token pipe");
				openedToken = token.slice(0, -1);
			} finally {
				closeSync(fd);
			}
		} catch (error) {
			host.report(ENGINE_OWNER, "LAYER_HANDLER_FAILED", "sessions:token", error);
		}
	}
	const watchers = new Map<string, FSWatcher>();
	const listeners = new Set<{ layer: string; listener: (row: LayerOpenedSession) => void }>();
	/** Exit code of an opened process this session saw end; null when a signal ended it. */
	const exitCodes = new Map<string, number | null>();
	let disposed = false;
	const folder = (name: string) => join(host.agentDir, "opened", name);
	// Each opened session consumes a one-shot token pipe before layers or tools exist; only its digest persists.
	// It is kept outside the session's own folder, so a process that was merely pointed at the folder cannot read
	// it there. (Another process of the same user can read any of these files: that is outside what this guards.)
	const tokenFile = (name: string) => join(host.agentDir, "opened-tokens", `${name}.token`);
	const tokenOf = (name: string) => (existsSync(tokenFile(name)) ? readBounded(tokenFile(name), 128) : undefined);
	const rows = () =>
		host
			.ledger()
			.list("session")
			.map((record) => record.data as LayerOpenedSession);
	function arm(name: string) {
		if (disposed || watchers.has(name)) return;
		try {
			const watcher = watch(folder(name), () => sync(name));
			watcher.on("error", () => lost(name));
			watchers.set(name, watcher);
		} catch {
			lost(name);
		}
	}
	function lost(name: string): void {
		const row = host.ledger().get(name)?.data as LayerOpenedSession | undefined;
		if (!row || row.state !== "working") return;
		if (row.pid !== undefined && processIsAlive(row.pid) && !exitCodes.has(name)) return;
		const next: LayerOpenedSession = {
			...row,
			state: "lost",
			history: [...row.history, { state: "lost", at: new Date().toISOString() }],
		};
		host.ledger().update(name, { state: "lost", data: next });
		watchers.get(name)?.close();
		watchers.delete(name);
		for (const { layer, listener } of listeners) void host.call(layer, "sessions:onChange", () => listener(next));
	}
	function sync(changedName?: string): LayerOpenedSession[] {
		for (const row of rows()) {
			if (changedName !== undefined && row.name !== changedName) continue;
			if (row.state !== "working") continue;
			try {
				const directory = folder(row.name);
				let state: LayerOpenedState = row.state;
				let result = row.result;
				let sessionId = row.sessionId;
				const claimPath = join(directory, "claim.json");
				const claim = existsSync(claimPath) ? readClaim(claimPath) : undefined;
				if (
					claim !== undefined &&
					claim.token !== undefined &&
					createHash("sha256").update(claim.token).digest("hex") === tokenOf(row.name)
				) {
					state = "done-claimed";
					result = claim.result;
				} else if (
					row.state === "working" &&
					row.pid !== undefined &&
					(exitCodes.has(row.name) || !processIsAlive(row.pid))
				) {
					const output = readOutput(join(directory, "output.jsonl"));
					result = output.text;
					sessionId = output.sessionId;
					// Closed only when the run reached its end. A process that died before that (killed, crashed) left an
					// unfinished run: failed when it exited by itself with an error code, lost when it was cut off.
					const exit = exitCodes.get(row.name);
					state = output.failed
						? "failed"
						: output.finished && output.text !== undefined
							? "closed"
							: typeof exit === "number" && exit !== 0
								? "failed"
								: "lost";
					const temporary = join(directory, `exit.${randomUUID()}.tmp`);
					writeFileSync(
						temporary,
						JSON.stringify({
							state,
							result,
							code: exitCodes.get(row.name) ?? output.code,
							at: new Date().toISOString(),
						}),
						{ mode: 0o600, flag: "wx" },
					);
					renameSync(temporary, join(directory, "exit.json"));
				}
				if (state !== row.state || result !== row.result || sessionId !== row.sessionId) {
					const next: LayerOpenedSession = {
						...row,
						state,
						result,
						sessionId,
						history:
							state === row.state ? row.history : [...row.history, { state, at: new Date().toISOString() }],
					};
					host.ledger().update(row.name, { state, data: next });
					for (const { layer, listener } of listeners)
						void host.call(layer, "sessions:onChange", () => listener(next));
				}
				if (state !== "working") {
					watchers.get(row.name)?.close();
					watchers.delete(row.name);
				}
			} catch {
				lost(row.name);
			}
		}
		return rows();
	}
	return {
		forLayer: (layer) => ({
			async open(spec) {
				if (
					!/^[a-z0-9][a-z0-9-]{0,39}$/.test(spec.name) ||
					host.ledger().get(spec.name) ||
					existsSync(folder(spec.name))
				)
					throw new LayerError("LAYER_INVALID_REGISTRATION", "invalid or existing opened session name");
				const directory = folder(spec.name);
				// Resolve flags before creating files: invalid inherited paths must not reserve a session name.
				const layerFlags = inheritedLayerFlags();
				mkdirSync(dirname(directory), { recursive: true, mode: 0o700 });
				mkdirSync(directory, { mode: 0o700 });
				let stdout: number | undefined;
				let stderr: number | undefined;
				let child: ChildProcess | undefined;
				let tokenCreated = false;
				try {
					const token = randomUUID();
					mkdirSync(join(host.agentDir, "opened-tokens"), { recursive: true, mode: 0o700 });
					rmSync(tokenFile(spec.name), { force: true });
					writeFileSync(tokenFile(spec.name), createHash("sha256").update(token).digest("hex"), {
						mode: 0o600,
						flag: "wx",
					});
					tokenCreated = true;
					stdout = openSync(join(directory, "output.jsonl"), "a", 0o600);
					stderr = openSync(join(directory, "stderr.log"), "a", 0o600);
					const target = options.spawnTarget ?? defaultSpawnTarget();
					const args = [
						...(target.endsWith(".ts") && !options.spawnTarget && !process.versions.bun
							? ["--import", join(getPackageDir(), "src", "experimental", "source-resolver.ts")]
							: []),
						...(isBunBinary && !options.spawnTarget ? [] : [target]),
						"--print",
						"--mode",
						"json",
						...(spec.model ? ["--model", `${spec.model.provider}/${spec.model.id}`] : []),
						// The opened session mounts the layers this one was started with, so the same tools and models exist there.
						...layerFlags,
						"--",
					];
					const env = { ...process.env };
					clearEngineVariable("OPENED_SESSION_TOKEN", env);
					const spawned = spawn(process.execPath, args, {
						cwd: spec.cwd,
						detached: true,
						stdio: ["pipe", stdout, stderr, "pipe"],
						env: {
							...env,
							[`${BRAND.envPrefix}_OPENED_SESSION`]: resolve(directory),
							[`${BRAND.envPrefix}_OPENED_SESSION_TOKEN_FD`]: "3",
						},
					});
					child = spawned;
					closeSync(stdout);
					stdout = undefined;
					closeSync(stderr);
					stderr = undefined;
					// Node exposes extra parent-side pipe entries as streams; fd 3 is child-side only.
					const tokenPipe = child.stdio[3] as Writable;
					tokenPipe.on("error", (error) =>
						host.report(layer.name, "LAYER_HANDLER_FAILED", "sessions:token", error),
					);
					tokenPipe.end(`${token}\n`);
					child.stdin!.on("error", (error) =>
						host.report(layer.name, "LAYER_HANDLER_FAILED", "sessions:stdin", error),
					);
					child.stdin!.end(spec.prompt);
					await new Promise<void>((resolve, reject) => {
						spawned.once("spawn", resolve);
						spawned.once("error", reject);
					});
					const startedAt = new Date().toISOString();
					const row: LayerOpenedSession = {
						name: spec.name,
						pid: child.pid,
						sessionId: undefined,
						cwd: spec.cwd,
						model: spec.model,
						state: "working",
						result: undefined,
						history: [{ state: "working", at: startedAt }],
					};
					host.ledger().add({
						id: spec.name,
						kind: "session",
						layer: layer.name,
						state: "working",
						title: spec.name,
						data: row,
					});
					child.once("exit", (code) => {
						exitCodes.set(spec.name, code);
						try {
							sync();
						} catch (error) {
							if (!disposed) host.report(layer.name, "LAYER_HANDLER_FAILED", "sessions:exit", error);
						}
					});
					child.unref();
					arm(spec.name);
					sync();
					return row;
				} catch (error) {
					if (child?.pid && child.exitCode === null && child.signalCode === null) {
						const pid = child.pid;
						try {
							if (process.platform === "win32") {
								const killer = spawn(
									`${process.env.SystemRoot ?? "C:\\Windows"}\\System32\\taskkill.exe`,
									["/PID", String(pid), "/T", "/F"],
									{ windowsHide: true, stdio: "ignore" },
								);
								await new Promise<void>((resolve, reject) => {
									killer.once("error", reject);
									killer.once("exit", (code) => (code === 0 ? resolve() : reject(Error("taskkill failed"))));
								});
							} else process.kill(-pid, "SIGKILL");
						} catch (failure) {
							if ((failure as NodeJS.ErrnoException).code !== "ESRCH")
								host.report(layer.name, "LAYER_HANDLER_FAILED", "sessions:stop", failure);
						}
					}
					watchers.get(spec.name)?.close();
					watchers.delete(spec.name);
					const record = host.ledger().get(spec.name);
					if (record?.kind === "session" && (record.data as LayerOpenedSession).pid === child?.pid) {
						const row = record.data as LayerOpenedSession;
						try {
							host.ledger().update(spec.name, {
								state: "failed",
								data: {
									...row,
									state: "failed",
									history: [...row.history, { state: "failed", at: new Date().toISOString() }],
								},
							});
						} catch (failure) {
							host.report(layer.name, "LAYER_HANDLER_FAILED", "sessions:failed", failure);
						}
					}
					if (tokenCreated) rmSync(tokenFile(spec.name), { force: true });
					rmSync(directory, { recursive: true, force: true });
					throw error;
				} finally {
					if (stdout !== undefined) closeSync(stdout);
					if (stderr !== undefined) closeSync(stderr);
				}
			},
			list: rows,
			get: (name) => {
				// The ledger also holds jobs, watches and signals under their own ids: only a session row is a session.
				const record = host.ledger().get(name);
				return record?.kind === "session" ? (record.data as LayerOpenedSession) : undefined;
			},
			sync,
			claimDone(result) {
				const directory = openedDirectory;
				const token = openedToken;
				if (!directory || !token) throw new LayerError("LAYER_NO_SESSION", "not inside an opened session");
				// The folder comes from the environment: it must be one of this engine's opened-session folders.
				const opened = resolve(host.agentDir, "opened");
				if (dirname(resolve(directory)) !== opened) {
					throw new LayerError("LAYER_NO_SESSION", "the opened-session folder is not one of this engine's");
				}
				const temporary = join(directory, `claim.${randomUUID()}.tmp`);
				writeFileSync(
					temporary,
					JSON.stringify({ state: "done-claimed", result, token, at: new Date().toISOString() }),
					{ mode: 0o600 },
				);
				renameSync(temporary, join(directory, "claim.json"));
			},
			onChange(listener) {
				const entry = { layer: layer.name, listener };
				listeners.add(entry);
				return () => {
					listeners.delete(entry);
				};
			},
		}),
		start() {
			disposed = false;
			for (const row of rows()) if (row.state === "working") arm(row.name);
			sync();
		},
		async dispose() {
			disposed = true;
			for (const watcher of watchers.values()) watcher.close();
			watchers.clear();
		},
	};
}

function readOutput(path: string): {
	text: string | undefined;
	sessionId: string | undefined;
	failed: boolean;
	readable: boolean;
	/** True when the output holds the record that ends a finished run. */
	finished: boolean;
	code: number | undefined;
} {
	let text: string | undefined;
	let sessionId: string | undefined;
	let failed = false;
	let readable = false;
	let finished = false;
	let code: number | undefined;
	const output = readBounded(path, 4 * 1024 * 1024);
	for (const line of output.split("\n")) {
		if (!line) continue;
		try {
			const event = JSON.parse(line) as {
				type: string;
				id?: string;
				code?: number;
				message?: { role?: string; stopReason?: string; content?: { type: string; text?: string }[] };
			};
			readable = true;
			if (
				event.type === "session" &&
				sessionId === undefined &&
				typeof event.id === "string" &&
				/^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,126}[A-Za-z0-9])?$/.test(event.id)
			)
				sessionId = event.id;
			if (event.type === "agent_end") finished = true;
			if (event.type === "error") failed = true;
			if (
				(event.type === "error" || event.type === "agent_end") &&
				typeof event.code === "number" &&
				Number.isSafeInteger(event.code)
			)
				code = event.code;
			if (event.type === "message_end" && event.message?.role === "assistant") {
				failed ||= event.message.stopReason === "error" || event.message.stopReason === "aborted";
				text = event.message.content
					?.filter((part) => part.type === "text")
					.map((part) => part.text ?? "")
					.join("");
			}
		} catch {
			/* A killed writer may leave one incomplete final line. */
		}
	}
	return { text, sessionId, failed, readable, finished, code };
}

function readBounded(path: string, limit: number): string {
	const initial = lstatSync(path);
	if (!initial.isFile() || initial.isSymbolicLink() || initial.size > limit)
		throw new Error("invalid opened-session file");
	const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
	try {
		const state = fstatSync(fd);
		if (!state.isFile() || state.size > limit || initial.dev !== state.dev || initial.ino !== state.ino)
			throw new Error("invalid opened-session file");
		const buffer = Buffer.alloc(limit + 1);
		let count = 0;
		while (count < buffer.length) {
			const read = readSync(fd, buffer, count, buffer.length - count, null);
			if (!read) break;
			count += read;
		}
		if (count > limit) throw new Error("opened-session file exceeds limit");
		return buffer.toString("utf8", 0, count);
	} finally {
		closeSync(fd);
	}
}
