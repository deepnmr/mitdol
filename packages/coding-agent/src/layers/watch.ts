// Standing command and file watches, persisted in the session ledger.
import { type ChildProcess, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { accessSync, constants, statSync, watch } from "node:fs";
import { delimiter, dirname, isAbsolute, join, resolve } from "node:path";
import { StringDecoder } from "node:string_decoder";
import type { LayerWatch, LayerWatchHandle } from "./api-types.ts";
import { LayerError } from "./errors.ts";
import type { HostServices, LayerFeature } from "./host-services.ts";
import { redactSecrets } from "./secrets.ts";
import { deliverWake, outsideText } from "./wake.ts";
import { createWatchMatcher } from "./watch-matcher.ts";

type WatchSpec =
	| { kind: "command"; spec: Parameters<LayerWatch["command"]>[0] }
	| { kind: "file"; spec: Parameters<LayerWatch["file"]>[0] };

const LINE_LIMIT = 1000;
const DELIVERIES_PER_MINUTE = 60;

function validate(entry: unknown): asserts entry is WatchSpec {
	if (typeof entry !== "object" || entry === null) throw new Error("invalid watch");
	const data = entry as Record<string, unknown>;
	if (typeof data.spec !== "object" || data.spec === null) throw new Error("invalid watch spec");
	const spec = data.spec as Record<string, unknown>;
	// On Windows a UNC or device path (\\host\share) would reach a remote server at every arm.
	const text = (value: unknown, max: number): value is string =>
		typeof value === "string" &&
		value.length > 0 &&
		value.length <= max &&
		!value.includes("\0") &&
		!(process.platform === "win32" && /^[\\/]{2}/.test(value));
	if (!text(spec.title, 4096)) throw new Error("invalid watch title");
	if (data.kind === "command") {
		if (
			!text(spec.command, 4096) ||
			!text(spec.pattern, 500) ||
			(spec.args !== undefined &&
				(!Array.isArray(spec.args) ||
					spec.args.length > 256 ||
					!spec.args.every((arg) => typeof arg === "string" && arg.length <= 65536 && !arg.includes("\0")))) ||
			(spec.cwd !== undefined && (!text(spec.cwd, 4096) || !isAbsolute(spec.cwd)))
		)
			throw new Error("invalid command watch");
		if (process.platform === "win32" && !isAbsolute(spec.command))
			throw new Error("Windows watches require an absolute executable path");
		new RegExp(spec.pattern);
	} else if (
		data.kind !== "file" ||
		!text(spec.path, 4096) ||
		!isAbsolute(spec.path) ||
		(spec.event !== "create" && spec.event !== "modify")
	)
		throw new Error("invalid file watch");
}

/** Creates standing watches. Disposing preserves their running ledger state for resume. */
export function createWatchFeature(
	host: HostServices,
): LayerFeature<LayerWatch> & { start(): void; dispose(): Promise<void> } {
	const running = new Map<string, () => Promise<void>>();
	const stopping = new Set<Promise<void>>();
	function track(id: string, layer: string) {
		const stop = running.get(id);
		running.delete(id);
		if (!stop) return;
		const pending = stop();
		stopping.add(pending);
		void pending.then(
			() => stopping.delete(pending),
			(error) => {
				stopping.delete(pending);
				host.report(layer, "LAYER_HANDLER_FAILED", "watch:stop", error);
			},
		);
	}
	function failed(id: string, error: unknown): void {
		// A failed watch is no longer running: a later stop must not signal a process group that is gone.
		running.delete(id);
		const row = host.ledger().get(id);
		if (row) host.ledger().update(id, { state: "stopped" });
		host.report(row?.layer ?? "", "LAYER_INVALID_REGISTRATION", "watch", error);
	}
	function arm(id: string, entry: WatchSpec): void {
		if (running.has(id)) return;
		let stopped = false;
		let count = 0;
		let excess = 0;
		let windowStart = Date.now();
		const deliver = (line: string) => {
			if (stopped) return;
			if (Date.now() - windowStart >= 60_000) {
				if (excess)
					deliverWake(host, "layer_watch", `${entry.spec.title}: ${excess} matching lines suppressed`, {
						watchId: id,
						kind: entry.kind,
					});
				windowStart = Date.now();
				count = 0;
				excess = 0;
			}
			if (count++ >= DELIVERIES_PER_MINUTE) {
				excess++;
				return;
			}
			deliverWake(host, "layer_watch", `${entry.spec.title}: ${line}`, { watchId: id, kind: entry.kind });
		};
		if (entry.kind === "command") {
			let closeSeen = false;
			const matcher = createWatchMatcher(
				entry.spec.pattern,
				deliver,
				// One slow line is skipped and reported; the watch goes on.
				(error) => {
					const row = host.ledger().get(id);
					host.report(row?.layer ?? "", "LAYER_HANDLER_FAILED", "watch:pattern", error);
				},
				(error) => {
					stopped = true;
					if (!closeSeen) track(id, host.ledger().get(id)?.layer ?? "");
					failed(id, error);
				},
			);
			let child: ChildProcess;
			try {
				child = spawn(entry.spec.command, [...(entry.spec.args ?? [])], {
					cwd: entry.spec.cwd,
					detached: true,
					shell: false,
					stdio: ["ignore", "pipe", "pipe"],
				});
			} catch (error) {
				matcher.dispose();
				throw error;
			}
			// Keep only a bounded prefix even when the command never prints a newline.
			for (const stream of [child.stdout!, child.stderr!]) {
				const decoder = new StringDecoder("utf8");
				let pending = "";
				let queued = 0;
				// A full matcher queue pauses the command's output (the pipe then blocks it) instead of dropping lines.
				const queueLine = (line: string) => {
					queued++;
					stream.pause();
					void matcher
						.match(outsideText(line), line)
						.catch((error: unknown) => {
							const row = host.ledger().get(id);
							host.report(row?.layer ?? "", "LAYER_HANDLER_FAILED", "watch:pattern", error);
						})
						.finally(() => {
							queued--;
							if (queued === 0) stream.resume();
						});
				};
				const consume = (chunk: string) => {
					for (const part of chunk.split(/(\n)/)) {
						if (part === "\n") {
							queueLine(pending.slice(0, LINE_LIMIT));
							pending = "";
						} else if (pending.length < LINE_LIMIT) pending += part.slice(0, LINE_LIMIT - pending.length);
					}
				};
				stream.on("data", (chunk: Buffer) => consume(decoder.write(chunk)));
				stream.on("end", () => {
					consume(decoder.end());
					if (pending) queueLine(pending.slice(0, LINE_LIMIT));
				});
			}
			let closeResolve: () => void;
			const closed = new Promise<void>((resolve) => {
				closeResolve = resolve;
			});
			child.once("error", (error) => {
				deliver(error.message);
				stopped = true;
				failed(id, error);
			});
			child.once("close", async (code) => {
				closeSeen = true;
				try {
					await matcher.drain();
					if (!stopped) {
						if (excess)
							deliverWake(host, "layer_watch", `${entry.spec.title}: ${excess} matching lines suppressed`, {
								watchId: id,
								kind: entry.kind,
							});
						// The end of the command is always reported, past the per-minute limit.
						deliverWake(host, "layer_watch", `${entry.spec.title}: exited with code ${code ?? 1}`, {
							watchId: id,
							kind: entry.kind,
						});
						host.ledger().update(id, { state: "fired" });
					}
				} catch (error) {
					host.report(host.ledger().get(id)?.layer ?? "", "LAYER_HANDLER_FAILED", "watch:close", error);
				} finally {
					matcher.dispose();
					running.delete(id);
					closeResolve();
				}
			});
			running.set(id, async () => {
				const closedBeforeStop = closeSeen;
				matcher.dispose();
				if (excess)
					deliverWake(host, "layer_watch", `${entry.spec.title}: ${excess} matching lines suppressed`, {
						watchId: id,
						kind: entry.kind,
					});
				stopped = true;
				if (child.pid && !closeSeen) {
					try {
						if (process.platform === "win32") {
							const killer = spawn(
								`${process.env.SystemRoot ?? "C:\\Windows"}\\System32\\taskkill.exe`,
								["/PID", String(child.pid), "/T", "/F"],
								{ shell: false, stdio: "ignore" },
							);
							killer.on("error", (error) => host.report("", "LAYER_HANDLER_FAILED", "watch:stop", error));
						} else process.kill(-child.pid, "SIGKILL");
					} catch (error) {
						if ((error as NodeJS.ErrnoException).code !== "ESRCH")
							host.report("", "LAYER_HANDLER_FAILED", "watch:stop", error);
					}
				}
				let timer: NodeJS.Timeout | undefined;
				await Promise.race([
					closed,
					new Promise<void>((resolve) => {
						timer = setTimeout(() => {
							child.stdout?.destroy();
							child.stderr?.destroy();
							resolve();
						}, 1000);
					}),
				]);
				clearTimeout(timer);
				if (child.pid && process.platform !== "win32" && !closedBeforeStop) {
					// `close` joins only the leader. Descendants with independent stdio can still be
					// exiting after it, so disposal must also observe the process group disappear.
					const pid = child.pid;
					await new Promise<void>((resolve, reject) => {
						const deadline = setTimeout(() => {
							clearImmediate(pending);
							reject(new Error("watch process group did not terminate"));
						}, 3000);
						let pending: NodeJS.Immediate;
						const check = () => {
							try {
								process.kill(-pid, 0);
								pending = setImmediate(check);
							} catch (error) {
								const { code } = error as NodeJS.ErrnoException;
								// macOS can report EPERM while the last killed member is being reaped.
								if (code === "EPERM") pending = setImmediate(check);
								else {
									clearTimeout(deadline);
									if (code === "ESRCH") resolve();
									else reject(error);
								}
							}
						};
						check();
					});
				}
			});
		} else {
			const { path, event } = entry.spec;
			// One look at the path: a file removed between two looks must not fail the registration.
			const initial = statSync(path, { bigint: true, throwIfNoEntry: false });
			const existed = initial !== undefined;
			const check = () => {
				if (stopped) return;
				try {
					const current = statSync(path, { bigint: true, throwIfNoEntry: false });
					const present = current !== undefined;
					if (event === "create" && (existed || !present)) return;
					if (event === "modify") {
						if (
							current?.mtimeNs === initial?.mtimeNs &&
							current?.ino === initial?.ino &&
							current?.size === initial?.size
						)
							return;
					}
					deliver(`${event}: ${path}`);
					stopped = true;
					watcher.close();
					running.delete(id);
					host.ledger().update(id, { state: "fired" });
				} catch (error) {
					stopped = true;
					watcher.close();
					running.delete(id);
					failed(id, error);
				}
			};
			const watcher = watch(dirname(path), check);
			watcher.on("error", (error) => {
				stopped = true;
				watcher.close();
				running.delete(id);
				failed(id, error);
			});
			// The system's file events start a little after `watch` returns (on macOS up to a second), so a change
			// made right after arming produces no event. The path is looked at again a few times to close that gap;
			// after that the events are the only trigger.
			queueMicrotask(check);
			const reconcile = [100, 500, 2000].map((delay) => setTimeout(check, delay));
			for (const timer of reconcile) timer.unref();
			running.set(id, async () => {
				stopped = true;
				for (const timer of reconcile) clearTimeout(timer);
				await new Promise<void>((resolve) => {
					watcher.once("close", resolve);
					watcher.close();
				});
			});
		}
	}
	function register(layer: string, entry: WatchSpec): LayerWatchHandle {
		try {
			validate(entry);
		} catch (error) {
			throw new LayerError("LAYER_INVALID_REGISTRATION", String(error));
		}
		const id = `watch:${randomUUID()}`;
		host.ledger().add({ id, kind: "watch", layer, title: entry.spec.title, state: "running", data: entry });
		try {
			arm(id, entry);
		} catch (error) {
			failed(id, error);
			throw new LayerError("LAYER_INVALID_REGISTRATION", String(error));
		}
		return {
			id,
			stop() {
				track(id, layer);
				host.ledger().update(id, { state: "stopped" });
			},
		};
	}
	return {
		forLayer: (layer) => ({
			command: (spec) => {
				const cwd = resolve(spec.cwd ?? host.extensionContext()?.cwd ?? process.cwd());
				const command = isAbsolute(spec.command)
					? spec.command
					: spec.command.includes("/")
						? resolve(cwd, spec.command)
						: (process.env.PATH ?? "")
								.split(delimiter)
								// An empty or relative PATH entry would be checked here but resolved in the watch's cwd at spawn.
								.filter((folder) => isAbsolute(folder))
								.map((folder) => join(folder, spec.command))
								.find((path) => {
									try {
										accessSync(path, constants.X_OK);
										return statSync(path).isFile();
									} catch {
										return false;
									}
								});
				if (command === undefined)
					throw new LayerError("LAYER_INVALID_REGISTRATION", "watch executable was not found in PATH");
				return register(layer.name, { kind: "command", spec: { ...spec, command, cwd } });
			},
			file: (spec) => register(layer.name, { kind: "file", spec }),
			list: () =>
				host
					.ledger()
					.list("watch")
					.filter((row) => row.layer === layer.name && row.state === "running")
					.map((row) => ({ id: row.id, title: row.title, kind: (row.data as WatchSpec).kind })),
		}),
		start() {
			for (const row of host.ledger().list("watch")) {
				if (row.state !== "running") continue;
				try {
					validate(row.data);
					if (!host.isMounted(row.layer)) throw new Error("watch layer is not mounted");
					if (row.data.kind === "command") {
						host.emitOutput({
							type: "layer_status",
							layer: row.layer,
							watch: row.id,
							state: "stopped",
							command: redactSecrets(row.data.spec.command),
							cwd: row.data.spec.cwd === undefined ? undefined : redactSecrets(row.data.spec.cwd),
						});
						throw new Error("stored command watch was stopped on resume; its layer must register it again");
					}
					arm(row.id, row.data);
				} catch (error) {
					failed(row.id, error);
				}
			}
		},
		async dispose() {
			const stops = [...running.values()];
			running.clear();
			await Promise.all([...stops.map((stop) => stop()), ...stopping]);
		},
	};
}
