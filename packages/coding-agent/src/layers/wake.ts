// Durable outside signals, acknowledged through a session-owned spool directory.
import { randomUUID } from "node:crypto";
import {
	closeSync,
	constants,
	existsSync,
	type FSWatcher,
	fstatSync,
	lstatSync,
	mkdirSync,
	openSync,
	readdirSync,
	readFileSync,
	readSync,
	renameSync,
	unlinkSync,
	watch,
	writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { getAgentDir } from "../config.ts";
import type { LayerWake, LayerWakeSignal } from "./api-types.ts";
import { LayerError } from "./errors.ts";
import type { HostServices, LayerFeature } from "./host-services.ts";
import { claimDirectory, LiveOwner, newOwner, ownerState, privateDirectory } from "./ledger.ts";
import { ENGINE_OWNER } from "./registry.ts";

const identifier = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/;

const SIGNAL_FILE_LIMIT = 66_560;
const SPOOL_EXPIRY_MS = 24 * 60 * 60 * 1000;

// Receipts and rejected files are disposable; pending signals keep their reserved capacity.
function trimSpool(folder: string, reserve: number): number {
	const files = readdirSync(folder).flatMap((name) => {
		const state = lstatSync(join(folder, name), { throwIfNoEntry: false });
		return state?.isFile() ? [{ name, modified: state.mtimeMs }] : [];
	});
	const pending = files.filter(({ name }) => name.endsWith(".signal")).length;
	const receipts = files
		.filter(({ name }) => name.endsWith(".answer") || name.endsWith(".invalid"))
		.sort((a, b) => a.modified - b.modified);
	for (const { name } of receipts.slice(0, Math.max(0, receipts.length + pending + reserve - 1024)))
		try {
			unlinkSync(join(folder, name));
		} catch {
			// A receipt may be locked or removed by its sender; pending signals still proceed.
		}
	return pending;
}

/** The pid recorded in an inbox's owner file, or undefined when there is none or it cannot be read. */
function inboxOwner(folder: string): ReturnType<typeof newOwner> | undefined {
	try {
		const fd = openSync(join(folder, "owner.json"), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
		let text: string;
		try {
			const state = fstatSync(fd);
			if (!state.isFile() || state.size > 1024) return undefined;
			const bytes = Buffer.alloc(1025);
			const count = readSync(fd, bytes, 0, bytes.length, null);
			if (count > 1024) return undefined;
			text = bytes.toString("utf8", 0, count);
		} finally {
			closeSync(fd);
		}
		const owner: unknown = JSON.parse(text);
		return typeof owner === "object" &&
			owner !== null &&
			"pid" in owner &&
			typeof owner.pid === "number" &&
			Number.isSafeInteger(owner.pid) &&
			owner.pid > 0
			? (owner as ReturnType<typeof newOwner>)
			: undefined;
	} catch {
		return undefined;
	}
}

/** The durable inbox of a session. */
export function wakeInboxDir(agentDir: string, sessionId: string): string {
	if (!identifier.test(sessionId)) throw new LayerError("LAYER_INVALID_REGISTRATION", "invalid session id");
	return join(agentDir, "wake", sessionId);
}

/** Head of a message that a crash may have delivered once already (see docs/LAYERS.md, delivery guarantee). */
export const REDELIVERED_NOTE =
	"This result may already have been delivered before a restart; do not repeat any outside action it caused.\n";

/** Deliver a custom message as a new turn when idle, or a steer while running. */
export function deliverWake(
	host: HostServices,
	customType: string,
	content: string,
	details: unknown,
	note = "",
): void {
	const metadata = { ...(typeof details === "object" && details !== null ? details : {}) } as Record<string, unknown>;
	delete metadata.redeliveryNote;
	delete metadata.untrustedOutsideData;
	host.pi.sendMessage(
		{
			customType,
			content,
			details: {
				...metadata,
				untrustedOutsideData: true,
				...(note ? { redeliveryNote: note } : {}),
			},
			display: true,
		},
		{ triggerTurn: true, deliverAs: "steer" },
	);
}

/** What text from outside the session may add to the conversation at most. */
const OUTSIDE_TEXT_LIMIT = 16_000;

/**
 * Text that did not come from the user or the model (a signal from another process, a line a watched command
 * printed) enters the conversation bounded and without control characters, whatever a source handler returned.
 */
export function outsideText(text: string): string {
	const clean = text.replace(
		/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\p{Cf}\p{Cs}\p{Default_Ignorable_Code_Point}\u2028\u2029]/gu,
		"",
	);
	if (clean.length <= OUTSIDE_TEXT_LIMIT) return clean;
	const end = /[\uD800-\uDBFF]/u.test(clean[OUTSIDE_TEXT_LIMIT - 1]) ? OUTSIDE_TEXT_LIMIT - 1 : OUTSIDE_TEXT_LIMIT;
	return `${clean.slice(0, end)}\n... ${clean.length - end} characters not shown ...`;
}

// The sender only knows an id. A nonempty pre-upgrade inbox has no provable owner: leave it alone.
function bindInbox(folder: string, session: string): boolean {
	const path = join(folder, "bound");
	try {
		const state = lstatSync(path, { throwIfNoEntry: false });
		if (!state) {
			if (
				readdirSync(folder).some(
					(name) =>
						!/^q-\d{20}-[a-f\d-]{36}\.signal$/.test(name) &&
						!name.startsWith(".post-") &&
						!name.startsWith(".bound-"),
				)
			)
				return false;
			atomicWrite(path, session);
			return true;
		}
		if (!state.isFile() || state.nlink !== 1 || state.size !== Buffer.byteLength(session)) return false;
		if (process.platform !== "win32" && (state.uid !== process.getuid?.() || (state.mode & 0o077) !== 0))
			return false;
		const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
		try {
			return readFileSync(fd, "utf8") === session;
		} finally {
			closeSync(fd);
		}
	} catch {
		return false;
	}
}

/** Creates the ordered signal consumer for this session. */
export function createWakeFeature(
	host: HostServices,
): LayerFeature<LayerWake> & { prepare(): void; ready(): void; start(): void; dispose(): Promise<void> } {
	const sources = new Map<string, { layer: string; handler: Parameters<LayerWake["registerSource"]>[1] }>();
	let folder: string | undefined;
	let watcher: FSWatcher | undefined;
	let active = false;
	let draining: Promise<void> = Promise.resolve();
	let dirty = false;
	let reconcile: NodeJS.Timeout[] = [];
	let owner: ReturnType<typeof newOwner> | undefined;
	let release: (() => void) | undefined;
	let verify: (() => void) | undefined;
	const reported = new Set<string>();
	function prepare() {
		if (folder) return;
		const session = host.ledger().sessionPath;
		if (!session) return;
		const id = host.layerContext().session.id();
		if (!id) throw new LayerError("LAYER_NO_SESSION", "wake requires a session");
		const inbox = wakeInboxDir(host.agentDir, id);
		const parent = dirname(inbox);
		try {
			mkdirSync(parent, { recursive: true, mode: 0o700 });
			const root = privateDirectory(parent, "wake");
			root.verify();
			mkdirSync(inbox, { recursive: true, mode: 0o700 });
			const leaf = privateDirectory(inbox, "wake");
			verify = () => {
				root.verify();
				leaf.verify();
			};
			verify();
		} catch {
			throw new LayerError("LAYER_INVALID_REGISTRATION", "unsafe wake inbox directory");
		}
		const run = newOwner();
		try {
			const claim = claimDirectory(join(parent, `.${id}.consumer`), run);
			release = claim.release;
			if (claim.foreign)
				host.report(ENGINE_OWNER, "LAYER_CONFLICT", "wake:owner", "taking over a wake inbox from another machine");
			const old = inboxOwner(inbox);
			if (old && !old.nonce && ownerState(old) === "live") throw new LiveOwner(old.pid);
			if (!bindInbox(inbox, session)) {
				host.report(
					ENGINE_OWNER,
					"LAYER_CONFLICT",
					"wake:binding",
					"wake inbox binding missing, unsafe or for another session file; inbox left untouched",
				);
				release();
				release = undefined;
				return;
			}
			verify();
			atomicWrite(join(inbox, "owner.json"), JSON.stringify(run));
			folder = inbox;
			owner = run;
		} catch (error) {
			release?.();
			release = undefined;
			if (!(error instanceof LiveOwner)) throw error;
			host.report(
				ENGINE_OWNER,
				"LAYER_CONFLICT",
				"wake:owner",
				`session ${id} has a live wake owner pid ${error.pid}; no wake delivery here`,
			);
		}
	}
	function ready() {
		if (!folder || !owner || active) return;
		verify?.();
		watcher = watch(folder, scan);
		active = true;
		atomicWrite(join(folder, "owner.json"), JSON.stringify({ ...owner, ready: owner.nonce }));
		scan();
		reconcile = [100, 500, 2000].map((delay) => setTimeout(scan, delay));
		for (const timer of reconcile) timer.unref();
	}
	const scan = () => {
		dirty = true;
		draining = draining
			.then(async () => {
				while (active && dirty && folder) {
					dirty = false;
					verify?.();
					trimSpool(folder, 0);
					const names = readdirSync(folder).sort();
					for (const name of names) {
						if (!active) break;
						const path = join(folder, name);
						if (!/\.(signal|answer|invalid)$/.test(name)) continue;
						const state = lstatSync(path, { throwIfNoEntry: false });
						if (!state) continue;
						if (!state.isFile()) {
							if (name.endsWith(".signal") && !lstatSync(`${path}.invalid`, { throwIfNoEntry: false })) {
								try {
									renameSync(path, `${path}.invalid`);
								} catch (error) {
									host.report(ENGINE_OWNER, "LAYER_HANDLER_FAILED", "wake:cleanup", error);
								}
							}
							if (!reported.has(name)) {
								reported.add(name);
								host.report(
									ENGINE_OWNER,
									"LAYER_INVALID_REGISTRATION",
									"wake:cleanup",
									`ignored non-file ${name}`,
								);
							}
							continue;
						}
						if (name.endsWith(".signal") && name.length > 200) {
							try {
								unlinkSync(path);
							} catch (error) {
								host.report("", "LAYER_HANDLER_FAILED", "wake:cleanup", error);
							}
							continue;
						}

						let raw: unknown;
						try {
							if (Math.abs(Date.now() - state.mtimeMs) > SPOOL_EXPIRY_MS) {
								unlinkSync(path);
								continue;
							}
							if (!name.endsWith(".signal")) continue;
							const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
							try {
								const opened = fstatSync(fd);
								if (!opened.isFile() || opened.size > SIGNAL_FILE_LIMIT) throw new Error("invalid signal file");
								const buffer = Buffer.alloc(SIGNAL_FILE_LIMIT + 1);
								let count = 0;
								while (count < buffer.length) {
									const size = readSync(fd, buffer, count, buffer.length - count, null);
									if (!size) break;
									count += size;
								}
								if (count > SIGNAL_FILE_LIMIT) throw new Error("signal file grew past limit");
								raw = JSON.parse(buffer.toString("utf8", 0, count));
							} finally {
								closeSync(fd);
							}
						} catch {
							try {
								if (!name.endsWith(".invalid")) renameSync(path, `${path}.invalid`);
							} catch {
								/* Another consumer removed it. */
							}
							continue;
						}
						if (!validSignal(raw)) {
							// Readable but not a signal: put aside like an unreadable file, and the queue goes on.
							try {
								renameSync(path, `${path}.invalid`);
							} catch {
								/* Another consumer removed it. */
							}
							continue;
						}
						const signal: LayerWakeSignal = {
							source: raw.source,
							id: raw.id,
							text: raw.text,
							receivedAt: new Date().toISOString(),
						};
						try {
							const source = sources.get(signal.source);
							let answer: string;
							if (!source || !host.isMounted(source.layer)) {
								if (!name.includes("-live-"))
									host.report(
										ENGINE_OWNER,
										"LAYER_INVALID_REGISTRATION",
										"wake:unknown",
										`Dropped queued signal from ${signal.source} with delivery id ${signal.id}`,
									);
								answer = "rejected: unknown source";
							} else if (host.ledger().claimed(`signal:${signal.source}:${signal.id}`)) answer = "duplicate";
							else if (host.ledger().claimed(`signal:${signal.source}:${signal.id}:delivering`)) {
								// A crash came between the hand-over and its record: deliver the stored text once more, flagged.
								const stored = host
									.ledger()
									.list("signal")
									.map((row) => row.data as { source?: unknown; id?: unknown; delivered?: unknown })
									.find((data) => data.source === signal.source && data.id === signal.id);
								if (typeof stored?.delivered !== "string") {
									answer = "rejected: stored delivery unavailable";
								} else {
									deliverWake(
										host,
										"layer_wake",
										stored.delivered,
										{ source: signal.source, id: signal.id, redelivered: true },
										REDELIVERED_NOTE,
									);
									host.ledger().claim(`signal:${signal.source}:${signal.id}`);
									answer = "accepted";
								}
							} else {
								const handled = await host.call(source.layer, `wake:${signal.source}`, async () => ({
									value: await source.handler(signal, host.layerContext()),
								}));
								const result: unknown = handled?.value;
								// A handler written in JavaScript can return anything: only a string replaces the signal's text.
								if (handled !== undefined && (typeof result === "string" || result === undefined)) {
									const text = typeof result === "string" ? result : signal.text;
									const key = `signal:${signal.source}:${signal.id}`;
									const data = { ...signal, delivered: text };
									if (host.ledger().get(key)) host.ledger().update(key, { data });
									else
										host.ledger().add({
											id: key,
											kind: "signal",
											layer: source.layer,
											state: "accepted",
											title: signal.source,
											data,
										});
									host.ledger().claim(`signal:${signal.source}:${signal.id}:delivering`);
									deliverWake(host, "layer_wake", text, {
										source: signal.source,
										id: signal.id,
										redelivered: false,
									});
									host.ledger().claim(`signal:${signal.source}:${signal.id}`);
									answer = "accepted";
								} else answer = "rejected: source declined signal";
							}
							atomicWrite(join(folder, `${name}.answer`), answer);
							unlinkSync(path);
						} catch (error) {
							host.report("", "LAYER_HANDLER_FAILED", "wake:signal", error);
							if (host.ledger().claimed(`signal:${signal.source}:${signal.id}:delivering`)) return;
							try {
								renameSync(path, `${path}.invalid`);
							} catch {
								/* Removed while handling. */
							}
						}
					}
				}
			})
			.catch((error: unknown) => host.report("", "LAYER_HANDLER_FAILED", "wake", error));
	};
	return {
		forLayer: (layer) => ({
			registerSource(source, handler) {
				if (!identifier.test(source)) throw new LayerError("LAYER_INVALID_REGISTRATION", "invalid wake source");
				if (sources.has(source)) throw new LayerError("LAYER_CONFLICT", `wake source ${source} already registered`);
				sources.set(source, { layer: layer.name, handler });
			},
			sources: () => [...sources].filter(([, owner]) => owner.layer === layer.name).map(([name]) => name),
		}),
		prepare,
		ready,
		start() {
			prepare();
			ready();
		},
		async dispose() {
			active = false;
			for (const timer of reconcile) clearTimeout(timer);
			watcher?.close();
			await draining;
			try {
				if (folder && owner && inboxOwner(folder)?.nonce === owner.nonce) unlinkSync(join(folder, "owner.json"));
			} finally {
				release?.();
				release = undefined;
				folder = undefined;
				owner = undefined;
				reported.clear();
			}
		},
	};
}

/** Runs the wake CLI subcommand, including receipt waiting without polling. */
export async function runWake(argv: string[]): Promise<number> {
	try {
		const [sessionId = "", ...args] = argv;
		const options = new Map<string, string>();
		for (let i = 0; i < args.length; i += 2) {
			const key = args[i];
			const value = args[i + 1];
			if (!["--source", "--id", "--text", "--timeout"].includes(key) || value === undefined || options.has(key))
				throw new Error("invalid wake arguments");
			options.set(key, value);
		}
		const signal = { source: options.get("--source"), id: options.get("--id"), text: options.get("--text") };
		if (!validSignal(signal)) throw new Error("invalid wake source, id or text (maximum 64KB)");
		const timeout = Number(options.get("--timeout") ?? 5000);
		if (!Number.isSafeInteger(timeout) || timeout <= 0 || timeout > 2147483647) throw new Error("invalid timeout");
		const folder = wakeInboxDir(getAgentDir(), sessionId);
		if (!existsSync(folder)) throw new Error("unknown session: no wake inbox");
		if (Buffer.byteLength(JSON.stringify(signal)) > SIGNAL_FILE_LIMIT)
			throw new Error("signal file exceeds 66,560 bytes");
		// Serialize sequence allocation and the quota check, never the receipt wait.
		const admission = join(dirname(folder), `.${sessionId}.posting`);
		const sender = newOwner();
		const deadline = Date.now() + timeout;
		let guard: ReturnType<typeof claimDirectory>;
		for (;;) {
			try {
				guard = claimDirectory(admission, sender);
				break;
			} catch (error) {
				if (!(error instanceof LiveOwner) || Date.now() >= deadline) throw error;
				await new Promise<void>((resolve) => setImmediate(resolve));
			}
		}
		let name: string;
		let live: boolean;
		try {
			if (trimSpool(folder, 1) >= 1024) throw Error("wake inbox is full (1024 signals)");
			let sequence = 0n;
			for (const file of readdirSync(folder)) {
				const number = /^q-(\d{20})-.*\.signal$/.exec(file)?.[1];
				if (number && BigInt(number) >= sequence) sequence = BigInt(number) + 1n;
			}
			const owner = inboxOwner(folder);
			live = !!owner && (!owner.nonce || owner.ready === owner.nonce) && ownerState(owner) === "live";
			name = `q-${String(sequence).padStart(20, "0")}-${live ? "live-" : ""}${randomUUID()}.signal`;
			atomicWrite(join(folder, name), JSON.stringify(signal));
		} finally {
			guard.release();
		}
		if (!live) {
			console.log("queued");
			return 0;
		}
		const answerPath = join(folder, `${name}.answer`);
		const answer = await new Promise<string>((resolve, reject) => {
			const watcher = watch(folder, { recursive: true }, check);
			const timer = setTimeout(() => {
				watcher.close();
				for (const pending of reconcile) clearTimeout(pending);
				reject(new Error("wake receipt timeout"));
			}, timeout);
			// File events start a little after `watch` returns, and the session may answer within that gap:
			// the answer is looked for again a few times, then the events are the only trigger.
			const reconcile = [50, 150, 400, 1000, 2500].map((delay) => setTimeout(check, delay));
			function check() {
				if (!existsSync(answerPath)) return;
				let text: string;
				try {
					const fd = openSync(answerPath, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
					try {
						const state = fstatSync(fd);
						if (!state.isFile() || state.size > 1024) throw new Error("invalid wake receipt");
						const bytes = Buffer.alloc(1025);
						const count = readSync(fd, bytes, 0, bytes.length, null);
						if (count > 1024) throw new Error("invalid wake receipt");
						text = bytes.toString("utf8", 0, count);
					} finally {
						closeSync(fd);
					}
				} catch (error) {
					watcher.close();
					clearTimeout(timer);
					for (const pending of reconcile) clearTimeout(pending);
					reject(error);
					return;
				}
				watcher.close();
				clearTimeout(timer);
				for (const pending of reconcile) clearTimeout(pending);
				try {
					unlinkSync(answerPath);
				} catch (error) {
					if ((error as NodeJS.ErrnoException).code !== "ENOENT")
						console.warn("Could not remove wake receipt:", error);
				}
				resolve(text);
			}
			// Publication can precede this watcher: check immediately too.
			check();
		});
		if (
			![
				"accepted",
				"duplicate",
				"rejected: unknown source",
				"rejected: source declined signal",
				"rejected: stored delivery unavailable",
			].includes(answer)
		)
			throw new Error("invalid wake receipt");
		console.log(answer);
		return answer === "accepted" || answer === "duplicate" ? 0 : 1;
	} catch (error) {
		console.error(error instanceof Error ? error.message : String(error));
		return 1;
	}
}

function validSignal(value: unknown): value is { source: string; id: string; text: string } {
	return (
		typeof value === "object" &&
		value !== null &&
		"source" in value &&
		typeof value.source === "string" &&
		identifier.test(value.source) &&
		"id" in value &&
		typeof value.id === "string" &&
		identifier.test(value.id) &&
		"text" in value &&
		typeof value.text === "string" &&
		Buffer.byteLength(value.text) <= 65536
	);
}

function atomicWrite(path: string, text: string): void {
	const temporary = join(dirname(path), (path.endsWith("bound") ? ".bound-" : ".post-") + randomUUID());
	writeFileSync(temporary, text, { mode: 0o600, flag: "wx" });
	renameSync(temporary, path);
}
