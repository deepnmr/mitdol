// The ledger: one append-only file per session that holds the state of everything running in the background
// for that session (child sessions, jobs, watches, outside signals, opened sessions) and which results were
// already delivered. One process writes it; a restart replays it.

import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
	appendFileSync,
	closeSync,
	constants,
	fchmodSync,
	fstatSync,
	fsyncSync,
	lstatSync,
	mkdirSync,
	openSync,
	readdirSync,
	readFileSync,
	readSync,
	realpathSync,
	renameSync,
	rmdirSync,
	unlinkSync,
	writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { LayerError } from "./errors.ts";
import { isLayerName } from "./manifest.ts";
import { redactSecrets, secretCount } from "./secrets.ts";

/** What a ledger record describes. */
export type LedgerKind = "child" | "job" | "watch" | "signal" | "session";

/** One thing the ledger tracks. `data` is whatever its feature needs to continue after a restart. */
export interface LedgerRecord {
	id: string;
	kind: LedgerKind;
	/** Name of the layer that started it. */
	layer: string;
	state: string;
	title: string;
	data: unknown;
	/** Process that last wrote the record. */
	pid: number;
	/** Identifies this engine process even when its pid is reused. */
	instance?: string;
	createdAt: string;
	updatedAt: string;
}

type LedgerLine = { op: "put"; record: LedgerRecord } | { op: "ticket"; ticket: string };

/** States in which a record still needs a live process. */
const LIVE_STATES = new Set(["queued", "running"]);
const INSTANCE = randomUUID();

function processStarted(pid: number): string | undefined {
	if (!Number.isSafeInteger(pid) || pid <= 0) return undefined;
	try {
		if (process.platform === "linux") {
			const boot = readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim();
			const proc = readFileSync(`/proc/${pid}/stat`, "utf8");
			const ticks = proc.slice(proc.lastIndexOf(")") + 2).split(" ")[19];
			if (boot && ticks) return `linux:${boot}:${ticks}`;
		}
		const started = execFileSync("/bin/ps", ["-o", "lstart=", "-p", String(pid)], {
			encoding: "utf8",
			timeout: 1000,
			env: { LC_ALL: "C", TZ: "UTC" },
		}).trim();
		return started ? `${started} UTC` : undefined;
	} catch {
		return undefined;
	}
}
/** Reads a process's start time for lock ownership; an object so tests can stand in for `ps`. */
export const ledgerProcessStart = { read: processStarted };

interface Owner {
	pid: number;
	instance?: string;
	started?: string;
	machine?: string;
	nonce?: string;
	ready?: string;
}

function machineIdentity(): string | undefined {
	try {
		let raw: string | undefined;
		if (process.platform === "linux") raw = readFileSync("/etc/machine-id", "utf8").trim();
		else if (process.platform === "darwin")
			raw = /"IOPlatformUUID"\s*=\s*"([\da-f-]+)"/i.exec(
				execFileSync("/usr/sbin/ioreg", ["-rd1", "-c", "IOPlatformExpertDevice"], {
					encoding: "utf8",
					timeout: 1500,
				}),
			)?.[1];
		else if (process.platform === "win32")
			raw = /MachineGuid\s+REG_SZ\s+([\da-f-]+)/i.exec(
				execFileSync(
					join(process.env.SystemRoot ?? "C:\\Windows", "System32", "reg.exe"),
					["query", "HKLM\\SOFTWARE\\Microsoft\\Cryptography", "/v", "MachineGuid"],
					{ encoding: "utf8", windowsHide: true, timeout: 1500 },
				),
			)?.[1];
		if (raw) return createHash("sha256").update(raw).digest("hex");
	} catch {
		/* Missing machine identity never proves a foreign owner. */
	}
	return undefined;
}
let machine: string | undefined | null;

export function newOwner(): Owner {
	if (machine === undefined) machine = machineIdentity() ?? null;
	const localStart = ledgerProcessStart.read(process.pid);
	return {
		pid: process.pid,
		instance: INSTANCE,
		started: localStart,
		machine: machine ?? undefined,
		nonce: randomUUID(),
	};
}

export function ownerState(owner: Owner): "foreign" | "live" | "stale" {
	if (machine === undefined) machine = machineIdentity() ?? null;
	if (machine && typeof owner.machine === "string" && owner.machine !== machine) return "foreign";
	if (!processIsAlive(owner.pid)) return "stale";
	if (typeof owner.started !== "string") return "live";
	const now = ledgerProcessStart.read(owner.pid);
	if (!now || now === owner.started) return "live";
	const ticks = /^linux:[\da-f-]+:\d+$/i;
	if (ticks.test(now) && ticks.test(owner.started)) return "stale";
	// ps rounds wall-clock starts to seconds. Only comparable, explicitly UTC dates prove reuse.
	const utc = /^[A-Za-z]{3} [A-Za-z]{3}\s+\d{1,2} \d\d:\d\d:\d\d \d{4} UTC$/;
	return utc.test(now) && utc.test(owner.started) && Math.abs(Date.parse(now) - Date.parse(owner.started)) > 3000
		? "stale"
		: "live";
}

export class LiveOwner extends LayerError {
	readonly pid: number;
	constructor(pid: number) {
		super("LAYER_CONFLICT", `ledger already has a writer (pid ${pid})`);
		this.pid = pid;
	}
}

/** Publish a complete nonempty directory. A stale reader can only unlink the nonce it inspected;
 * rename cannot replace a nonempty winner, and an empty directory is safe to replace after a kill. */
export function claimDirectory(
	path: string,
	owner: Owner,
	shareProcess = false,
): { release(): void; foreign: boolean } {
	const candidate = join(dirname(path), `.candidate-${owner.nonce}`);
	const token = String(owner.nonce);
	const marker = join(path, token);
	let foreign = false;
	mkdirSync(candidate, { mode: 0o700 });
	try {
		writeFileSync(join(candidate, token), JSON.stringify(owner), { flag: "wx", mode: 0o600 });
		for (;;) {
			try {
				renameSync(candidate, path);
				break;
			} catch (error) {
				if (!["ENOTEMPTY", "EEXIST", "EPERM", "EACCES"].includes((error as NodeJS.ErrnoException).code ?? ""))
					throw error;
			}
			try {
				if (ownPrivate(path, "directory")) throw new LayerError("LAYER_CONFLICT", "unsafe ledger lock directory");
				const entries = readdirSync(path);
				if (!entries.length) {
					if (process.platform === "win32") rmdirSync(path);
					continue;
				}
				if (entries.length !== 1 || !/^[-\da-f]{36}$/.test(entries[0]))
					throw new LayerError("LAYER_CONFLICT", "unsafe ledger lock entry");
				const previous = join(path, entries[0]);
				if (ownPrivate(previous, "file")) throw new LayerError("LAYER_CONFLICT", "unsafe ledger lock entry");
				const current: Owner = JSON.parse(readFileSync(previous, "utf8"));
				const state = ownerState(current);
				if (state === "live") {
					if (shareProcess && current.pid === process.pid && current.instance === INSTANCE)
						return { release() {}, foreign: false };
					throw new LiveOwner(current.pid);
				}
				foreign ||= state === "foreign";
				unlinkSync(previous);
			} catch (error) {
				if (!["ENOENT", "ENOTEMPTY"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
			}
		}
	} finally {
		if (lstatSync(candidate, { throwIfNoEntry: false })) {
			try {
				unlinkSync(join(candidate, token));
			} finally {
				rmdirSync(candidate);
			}
		}
	}
	return {
		foreign,
		release() {
			try {
				unlinkSync(marker);
				rmdirSync(path);
			} catch (error) {
				if (!["ENOENT", "ENOTEMPTY", "EEXIST"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
			}
		},
	};
}

// Persistence only: delivery in the live host keeps the original payload.
function diskLine(line: LedgerLine): string {
	if (line.op === "ticket" || (line.record.kind !== "signal" && line.record.kind !== "job"))
		return JSON.stringify(line);
	const data = { ...(line.record.data as Record<string, unknown>) };
	for (const field of ["text", "delivered"]) {
		const value = data[field];
		if (typeof value === "string") data[field] = redactSecrets(value).slice(0, 65536);
	}
	return JSON.stringify({ op: "put", record: { ...line.record, data } });
}

/** Only the newest 256 accepted signal payloads are retained; delivery tickets last for the session. */
const SIGNAL_RECORD_LIMIT = 256;

/**
 * Checks that a path is the user's own and closed to everyone else. Returns what is wrong: a symbolic link, a
 * different owner, the wrong kind of file (or a second hard link), or a mode that lets others in.
 */
function ownPrivate(path: string, kind: "file" | "directory"): "link" | "owner" | "kind" | "mode" | undefined {
	const state = lstatSync(path);
	if (state.isSymbolicLink()) return "link";
	if (kind === "directory" ? !state.isDirectory() : !state.isFile() || state.nlink !== 1) return "kind";
	// Windows has no owner id or mode bits of this kind; the user profile's own access rules apply there.
	if (process.platform === "win32") return undefined;
	if (state.uid !== process.getuid?.()) return "owner";
	return (state.mode & 0o077) === 0 ? undefined : "mode";
}

/** Repair only the directory inspected, never a replacement at the same path. */
export function privateDirectory(
	path: string,
	kind: "ledger" | "wake" | "agent",
): { verify(): void; repaired: boolean } {
	const initial = lstatSync(path);
	const verify = () => {
		const current = lstatSync(path);
		if (!current.isDirectory() || current.dev !== initial.dev || current.ino !== initial.ino)
			throw Error("directory changed while opening");
	};
	if (
		!initial.isDirectory() ||
		(process.platform !== "win32" &&
			(initial.uid !== process.getuid?.() || (kind === "wake" && (initial.mode & 0o022) !== 0)))
	)
		throw Error("unsafe directory");
	if (process.platform === "win32") return { verify, repaired: false };
	const fd = openSync(path, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
	try {
		const opened = fstatSync(fd);
		if (opened.dev !== initial.dev || opened.ino !== initial.ino) throw Error("directory changed while opening");
		const mode = kind === "agent" ? opened.mode & 0o755 : 0o700;
		if ((opened.mode & 0o777) !== mode) fchmodSync(fd, mode);
		verify();
		return { verify, repaired: (opened.mode & 0o077) !== 0 };
	} finally {
		closeSync(fd);
	}
}

interface LedgerStorage {
	role?: "host";
	file: string;
	id: string;
	session: string;
}

// A new session is not flushed until its first conversation. Resolve every existing component,
// including a symlink to an existing session, without creating the session file or its directories.
function sessionPath(path: string): string {
	if (lstatSync(path, { throwIfNoEntry: false })) return realpathSync(path);
	const parent = dirname(path);
	if (parent === path) throw new Error("cannot resolve session path");
	return join(sessionPath(parent), basename(path));
}

/** The ledger of one session. Without a file (a session kept in memory) it lives in memory only. */
export class Ledger {
	private storage: LedgerStorage | undefined;

	/** Only a usable, file-backed ledger can own a durable inbox. */
	get sessionPath(): string | undefined {
		return this.storage?.session;
	}

	static forSession(folder: string, id: string, file: string, role?: "host"): Ledger {
		let session: string;
		try {
			session = sessionPath(resolve(file));
		} catch {
			return new Ledger(undefined, "cannot resolve ledger binding; using memory only");
		}
		const suffix = createHash("sha256").update(session).digest("hex").slice(0, 16);
		// Preserve ordinary existing names. Other identities use lower-case UTF-16 hex (including lone surrogates),
		// so "Abc" and "abc" stay different even on case-insensitive volumes. Long names use the full digest;
		// the binding record still verifies the exact original identity before any ledger is replayed.
		let name = /^[a-z0-9_-]{1,128}$/.test(id)
			? id
			: `~${Array.from({ length: id.length }, (_, index) => id.charCodeAt(index).toString(16).padStart(4, "0")).join("")}`;
		if (name.length > 180) name = `~hash-${createHash("sha256").update(Buffer.from(id, "utf16le")).digest("hex")}`;
		return new Ledger({ file: join(folder, `${name}.${suffix}.jsonl`), session, id, role });
	}

	private records = new Map<string, LedgerRecord>();
	private tickets = new Set<string>();
	private lines = 0;
	/** How many credentials were known when the whole file was last written; it may show those registered later. */
	private maskedSecrets = 0;

	/** Why stored records were not taken over, when they were not. */
	readonly problem: string | undefined;

	/**
	 * What a ledger file says is replayed into the session (a finished job's result is delivered to the model),
	 * so it is taken over only when nobody but the user could have written it: a regular file of the user's own,
	 * with one name, readable and writable by the owner only, in a folder of the same kind. Anything else is put
	 * aside unread and the ledger starts empty.
	 */
	constructor(storage: LedgerStorage | undefined, problem?: string) {
		this.problem = problem;
		if (!storage) return;
		this.storage = storage;
		const { file, id } = storage;
		const folder = dirname(file);
		let folderProblem: ReturnType<typeof ownPrivate>;
		try {
			mkdirSync(folder, { recursive: true, mode: 0o700 });
			if (ownPrivate(folder, "directory") === "owner") {
				this.storage = undefined;
				this.problem = `the ledger folder is not usable (owner): ${folder}`;
				return;
			}
			const checked = privateDirectory(folder, "ledger");
			folderProblem = checked.repaired ? "mode" : undefined;
			if (checked.repaired) {
				for (const name of readdirSync(folder)) {
					if (name.endsWith(".jsonl") && join(folder, name) !== file) {
						checked.verify();
						putAside(join(folder, name), "folder was open");
					}
				}
			}
			checked.verify();
		} catch {
			this.storage = undefined;
			this.problem = `the ledger folder cannot be prepared (link, owner or mode): ${folder}`;
			return;
		}
		try {
			this.problem = this.lock(file, storage.role === "host") ?? this.problem;
		} catch (error) {
			if (error instanceof LayerError && error.message.startsWith("unsafe ledger lock")) {
				this.storage = undefined;
				this.problem = error.message;
				return;
			}
			throw error;
		}
		try {
			// The old id-only name is never a source of work, even on the first open after an upgrade.
			const legacy = /^[a-z0-9_-]{1,128}$/.test(id) ? join(folder, `${id}.jsonl`) : undefined;
			if (legacy !== undefined && file !== legacy && lstatSync(legacy, { throwIfNoEntry: false })) {
				this.problem = putAside(legacy, "missing binding");
			}
			if (lstatSync(file, { throwIfNoEntry: false })) {
				const unsafe = ownPrivate(file, "file") ?? folderProblem;
				if (unsafe) this.problem = putAside(file, unsafe);
				else {
					const result = this.replay(storage);
					if (result === "matched") return;
					if (result === "mismatch") {
						this.storage = undefined;
						this.unlock();
						this.problem = "ledger binding does not match this session; using memory only";
						return;
					}
					this.problem = putAside(file, "missing binding");
				}
			}
			writeFileSync(file, bindingLine(storage), { flag: "wx", mode: 0o600 });
		} catch (error) {
			this.unlock();
			throw error;
		}
	}

	private release: (() => void) | undefined;
	close(): void {
		try {
			// Only the exclusive writer knows every line of the file.
			if (this.storage?.role === "host" && this.showsLateSecrets()) this.rewrite(this.storage);
		} finally {
			this.unlock();
		}
	}

	private unlock(): void {
		this.release?.();
		this.release = undefined;
		this.storage = undefined;
	}

	private lock(file: string, exclusive: boolean): string | undefined {
		const directory =
			basename(dirname(file)) === "ledger"
				? join(dirname(dirname(file)), "ledger-locks")
				: join(dirname(file), ".ledger-locks");
		mkdirSync(directory, { recursive: true, mode: 0o700 });
		if (ownPrivate(directory, "directory")) throw new LayerError("LAYER_CONFLICT", "unsafe ledger lock directory");
		const path = join(directory, `${basename(dirname(file))}-${basename(file)}.lock`);
		const owner = newOwner();
		const claim = claimDirectory(`${path}.claim`, owner, !exclusive);
		try {
			let foreign = claim.foreign;
			const state = lstatSync(path, { throwIfNoEntry: false });
			if (state) {
				if (
					!state.isFile() ||
					(process.platform !== "win32" && (state.uid !== process.getuid?.() || (state.mode & 0o077) !== 0))
				)
					throw new LayerError("LAYER_CONFLICT", "unsafe ledger lock");
				let old: Owner | undefined;
				try {
					old = JSON.parse(readFileSync(path, "utf8"));
				} catch {
					/* Legacy incomplete claims are inert. */
				}
				if (old && !(old.instance === INSTANCE && old.pid === process.pid && !exclusive)) {
					const status = ownerState(old);
					foreign ||= status === "foreign";
					if (status === "live") throw new LiveOwner(old.pid);
				}
			}
			const temporary = join(directory, `.owner-${owner.nonce}`);
			writeFileSync(temporary, JSON.stringify(owner), { flag: "wx", mode: 0o600 });
			renameSync(temporary, path);
			this.release = () => {
				try {
					if (
						lstatSync(path, { throwIfNoEntry: false }) &&
						JSON.parse(readFileSync(path, "utf8"))?.nonce === owner.nonce
					)
						unlinkSync(path);
				} finally {
					claim.release();
				}
			};
			return foreign ? "taking over a ledger left by another machine" : undefined;
		} catch (error) {
			claim.release();
			throw error;
		}
	}

	/** Adds a record. The id must be new. */
	add(record: Omit<LedgerRecord, "pid" | "createdAt" | "updatedAt">): LedgerRecord {
		if (this.records.has(record.id)) throw new Error(`ledger record ${record.id} exists`);
		const now = new Date().toISOString();
		const full: LedgerRecord = { ...record, pid: process.pid, instance: INSTANCE, createdAt: now, updatedAt: now };
		this.write({ op: "put", record: full });
		return full;
	}

	/** Changes state, title or data of a record and returns the new record. */
	update(id: string, patch: Partial<Pick<LedgerRecord, "state" | "title" | "data">>): LedgerRecord {
		const current = this.records.get(id);
		if (current === undefined) throw new Error(`ledger record ${id} does not exist`);
		const next: LedgerRecord = {
			...current,
			...patch,
			pid: process.pid,
			instance: INSTANCE,
			updatedAt: new Date().toISOString(),
		};
		this.write({ op: "put", record: next });
		return next;
	}

	get(id: string): LedgerRecord | undefined {
		return this.records.get(id);
	}

	/** Records in the order they were first added, optionally of one kind. */
	list(kind?: LedgerKind): LedgerRecord[] {
		const all = [...this.records.values()];
		return kind === undefined ? all : all.filter((record) => record.kind === kind);
	}

	/**
	 * Claims the right to deliver something once. True the first time a ticket is seen, false ever after,
	 * also after a restart.
	 */
	claim(ticket: string): boolean {
		if (this.tickets.has(ticket)) return false;
		this.write({ op: "ticket", ticket });
		return true;
	}

	/** True when the ticket was claimed before. */
	claimed(ticket: string): boolean {
		return this.tickets.has(ticket);
	}

	/**
	 * Marks every record that still needs a live process but was written by a process that is gone as
	 * `interrupted`, and returns those records. Call when a session starts.
	 */
	markInterrupted(_isAlive: (pid: number) => boolean): LedgerRecord[] {
		const interrupted: LedgerRecord[] = [];
		for (const record of this.list()) {
			// Only work that lived inside the dead process is lost with it. A watch is armed again by the next
			// process, and an opened session is a process of its own that its registry follows.
			if (record.kind !== "job" && record.kind !== "child") continue;
			if (!LIVE_STATES.has(record.state) || (record.pid === process.pid && record.instance === INSTANCE)) continue;
			interrupted.push(this.update(record.id, { state: "interrupted" }));
		}
		return interrupted;
	}

	private write(line: LedgerLine): void {
		// JSON is the persistence boundary: validate the exact value that replay will see, including cycles.
		let stored: unknown;
		try {
			stored = JSON.parse(JSON.stringify(line));
		} catch {
			throw new LayerError("LAYER_INVALID_REGISTRATION", "invalid ledger value");
		}
		if (!validLedgerLine(stored)) throw new LayerError("LAYER_INVALID_REGISTRATION", "invalid ledger value");
		if (stored.op === "put" && stored.record.kind === "signal" && stored.record.state === "rejected")
			throw new LayerError("LAYER_INVALID_REGISTRATION", "rejected signals are not persisted");
		if (this.storage !== undefined) {
			const fd = openSync(
				this.storage.file,
				constants.O_WRONLY | constants.O_APPEND | constants.O_NOFOLLOW | constants.O_NONBLOCK,
				0o600,
			);
			try {
				const state = fstatSync(fd);
				if (
					!state.isFile() ||
					state.nlink !== 1 ||
					(process.platform !== "win32" && (state.uid !== process.getuid?.() || (state.mode & 0o077) !== 0))
				)
					throw new LayerError("LAYER_CONFLICT", "unsafe ledger file");
				appendFileSync(fd, `${diskLine(stored)}\n`);
			} finally {
				closeSync(fd);
			}
			this.lines++;
		}
		this.apply(stored);
		const signals = this.list("signal");
		for (const record of signals.slice(0, Math.max(0, signals.length - SIGNAL_RECORD_LIMIT)))
			this.records.delete(record.id);
		if (
			this.storage !== undefined &&
			(signals.length > SIGNAL_RECORD_LIMIT ||
				this.lines > (this.records.size + this.tickets.size) * 4 + 64 ||
				this.showsLateSecrets())
		)
			this.rewrite(this.storage);
	}

	/** True when a job or signal text on disk may hold a credential that was registered after it was written. */
	private showsLateSecrets(): boolean {
		if (secretCount() === this.maskedSecrets) return false;
		return [...this.records.values()].some(({ kind }) => kind === "job" || kind === "signal");
	}

	private apply(line: LedgerLine): void {
		if (line.op === "put") {
			if (line.record.kind === "signal" && line.record.state === "rejected") return;
			this.records.set(line.record.id, line.record);
		} else this.tickets.add(line.ticket);
	}

	/**
	 * Reads the file back. A line that does not parse can only be the tail a killed process left half written;
	 * it is dropped. When the file holds many more lines than records it is rewritten to one line per record.
	 */
	private replay(storage: LedgerStorage): "matched" | "mismatch" | "missing" {
		const { file, id, session } = storage;
		const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
		let text: string;
		try {
			const state = fstatSync(fd);
			if (
				!state.isFile() ||
				state.nlink !== 1 ||
				(process.platform !== "win32" && (state.uid !== process.getuid?.() || (state.mode & 0o077) !== 0))
			)
				throw new LayerError("LAYER_CONFLICT", "unsafe ledger file");
			const binding = readBinding(fd);
			if (!binding) return "missing";
			if (binding.id !== id || binding.session !== session) return "mismatch";
			text = readFileSync(fd, "utf8");
		} finally {
			closeSync(fd);
		}
		let dropped = false;
		let malformed = false;
		const invalidIds = new Set<string>();
		for (const raw of text.split("\n")) {
			if (raw === "") continue;
			try {
				const line: unknown = JSON.parse(raw);
				if (!validLedgerLine(line)) {
					// A malformed later update must not resurrect an earlier running state.
					if (
						typeof line === "object" &&
						line !== null &&
						"record" in line &&
						typeof line.record === "object" &&
						line.record !== null &&
						"id" in line.record &&
						typeof line.record.id === "string"
					)
						invalidIds.add(line.record.id);
					throw new Error("invalid ledger record");
				}
				this.apply(line);
				if (line.op === "put" && line.record.kind === "signal" && line.record.state === "rejected") dropped = true;
				this.lines++;
			} catch {
				console.warn("Dropped invalid layer ledger line");
				dropped = true;
				malformed = true;
			}
		}
		if (dropped) {
			if (malformed) {
				const archives = readdirSync(dirname(file))
					.filter((name) => name.startsWith(`${basename(file)}.invalid-`))
					.map((name) => ({ path: join(dirname(file), name), state: lstatSync(join(dirname(file), name)) }))
					.filter(
						({ state }) => state.isFile() && (process.platform === "win32" || state.uid === process.getuid?.()),
					)
					.sort((a, b) => a.state.mtimeMs - b.state.mtimeMs);
				let bytes = archives.reduce((total, entry) => total + entry.state.size, 0);
				while (archives.length >= 4 || bytes > 8 * 1024 * 1024) {
					const oldest = archives.shift();
					if (!oldest) break;
					bytes -= oldest.state.size;
					unlinkSync(oldest.path);
				}
				const saved = openSync(`${file}.invalid-${randomUUID()}`, "wx", 0o600);
				try {
					writeFileSync(saved, bindingLine(storage) + text.slice(0, 1024 * 1024));
					fsyncSync(saved);
				} finally {
					closeSync(saved);
				}
			}
			for (const id of invalidIds) {
				const row = this.records.get(id);
				if (row?.kind === "signal") {
					this.records.delete(id);
					continue;
				}
				if (row)
					this.apply({
						op: "put",
						record: {
							...row,
							state: row.kind === "watch" ? "stopped" : row.kind === "session" ? "lost" : "failed",
							data: row.kind === "job" ? { text: "Invalid persisted ledger update" } : row.data,
						},
					});
			}
		}
		const needed = this.records.size + this.tickets.size;
		const signals = this.list("signal");
		for (const record of signals.slice(0, Math.max(0, signals.length - SIGNAL_RECORD_LIMIT)))
			this.records.delete(record.id);
		if (signals.length > SIGNAL_RECORD_LIMIT) dropped = true;
		if (dropped || (text && !text.endsWith("\n")) || this.lines > needed * 4 + 64) this.rewrite(storage);
		return "matched";
	}

	private rewrite(storage: LedgerStorage): void {
		const { file } = storage;
		const lines: LedgerLine[] = [
			...[...this.records.values()].map((record): LedgerLine => ({ op: "put", record })),
			...[...this.tickets].map((ticket): LedgerLine => ({ op: "ticket", ticket })),
		];
		const known = secretCount();
		const temporary = `${file}.${randomUUID()}.tmp`;
		const fd = openSync(temporary, "wx", 0o600);
		try {
			writeFileSync(fd, bindingLine(storage) + lines.map((line) => `${diskLine(line)}\n`).join(""));
			fsyncSync(fd);
		} catch (error) {
			unlinkSync(temporary);
			throw error;
		} finally {
			closeSync(fd);
		}
		renameSync(temporary, file);
		this.lines = lines.length;
		this.maskedSecrets = known;
	}
}

function putAside(file: string, reason: string): string {
	const aside = `${file}.untrusted-${randomUUID()}`;
	renameSync(file, aside);
	return `a stored ledger was not taken over (${reason}); kept as ${aside}`;
}

function bindingLine({ session, id }: LedgerStorage): string {
	return `${JSON.stringify({ op: "bind", session, id })}\n`;
}

// Do not read past the first line until ownership is established. Allow even a fully escaped long path.
function readBinding(fd: number): { id: unknown; session: unknown } | undefined {
	const bytes = Buffer.alloc(256 * 1024);
	for (let i = 0; i < bytes.length; i++) {
		if (!readSync(fd, bytes, i, 1, null)) return undefined;
		if (bytes[i] !== 10) continue;
		try {
			const line: unknown = JSON.parse(bytes.toString("utf8", 0, i));
			if (typeof line === "object" && line !== null && "op" in line && line.op === "bind") {
				return { id: "id" in line ? line.id : undefined, session: "session" in line ? line.session : undefined };
			}
		} catch {
			// An unreadable first line cannot establish ownership either.
		}
		return undefined;
	}
	return undefined;
}

function validLedgerLine(value: unknown): value is LedgerLine {
	if (typeof value !== "object" || value === null) return false;
	const line = value as Record<string, unknown>;
	const text = (value: unknown, max: number): value is string =>
		typeof value === "string" && value.length > 0 && value.length <= max;
	if (line.op === "ticket") return text(line.ticket, 512);
	if (line.op !== "put" || typeof line.record !== "object" || line.record === null) return false;
	const record = line.record as Record<string, unknown>;
	const states: Record<string, readonly string[]> = {
		child: ["queued", "running", "completed", "failed", "cancelled", "interrupted"],
		job: ["queued", "running", "completed", "failed", "cancelled", "interrupted"],
		watch: ["running", "fired", "stopped"],
		signal: ["accepted", "rejected"],
		session: ["working", "done-claimed", "closed", "failed", "lost"],
	};
	if (
		!text(record.kind, 16) ||
		!Object.hasOwn(states, record.kind) ||
		!text(record.state, 32) ||
		!states[record.kind].includes(record.state)
	)
		return false;
	if (
		!text(record.id, record.kind === "signal" ? 264 : 256) ||
		!/^[A-Za-z0-9_.:-]+$/.test(record.id) ||
		record.id === "." ||
		record.id === ".." ||
		(!(record.kind === "signal" && record.state === "rejected" && record.layer === "") &&
			(!text(record.layer, 40) || !isLayerName(record.layer))) ||
		typeof record.title !== "string" ||
		record.title.length > 4096
	)
		return false;
	if (typeof record.pid !== "number" || !Number.isSafeInteger(record.pid) || record.pid <= 0) return false;
	if (
		!text(record.createdAt, 40) ||
		!Number.isFinite(Date.parse(record.createdAt)) ||
		!text(record.updatedAt, 40) ||
		!Number.isFinite(Date.parse(record.updatedAt))
	)
		return false;
	if (typeof record.data !== "object" || record.data === null || Array.isArray(record.data)) return false;
	const data = record.data as Record<string, unknown>;
	if (record.kind === "job" && data.text !== undefined && typeof data.text !== "string") return false;
	if (
		record.kind === "job" &&
		(record.state === "completed" || record.state === "failed") &&
		typeof data.text !== "string"
	)
		return false;
	if (record.kind === "watch") {
		if (typeof data.spec !== "object" || data.spec === null || Array.isArray(data.spec)) return false;
		const spec = data.spec as Record<string, unknown>;
		if (!text(spec.title, 4096)) return false;
		if (data.kind === "command") {
			if (
				!text(spec.command, 4096) ||
				!text(spec.pattern, 4096) ||
				(spec.args !== undefined &&
					(!Array.isArray(spec.args) || !spec.args.every((arg) => typeof arg === "string" && arg.length <= 65536)))
			)
				return false;
			if (spec.cwd !== undefined && typeof spec.cwd !== "string") return false;
		} else if (data.kind !== "file" || !text(spec.path, 4096) || (spec.event !== "create" && spec.event !== "modify"))
			return false;
	}
	if (
		record.kind === "signal" &&
		(!text(data.id, 256) || !text(data.source, 256) || typeof data.text !== "string" || !text(data.receivedAt, 40))
	)
		return false;
	if (record.kind === "child" && (typeof data.model !== "object" || data.model === null)) return false;
	if (
		record.kind === "session" &&
		(!text(data.name, 256) ||
			!/^[a-z0-9][a-z0-9-]{0,39}$/.test(data.name) ||
			!text(data.cwd, 4096) ||
			typeof data.pid !== "number" ||
			!Number.isSafeInteger(data.pid) ||
			data.pid <= 0 ||
			!Array.isArray(data.history))
	)
		return false;
	// Persisted payloads are untrusted even when all metadata is valid. Match the result boundary's 64 KB limit.
	const pending: unknown[] = [record.data];
	let size = 0;
	while (pending.length) {
		const item = pending.pop();
		if (typeof item === "string") {
			size += item.length;
			if (item.length > 65536) return false;
		} else if (typeof item === "object" && item !== null) {
			// Arrays and keys count too: a huge array or a megabyte key name must fail the budget, not pass it.
			for (const key in item) {
				if (!Object.hasOwn(item, key)) continue;
				size += key.length;
				if (key.length > 4096 || pending.length + size >= 262144) return false;
				pending.push((item as Record<string, unknown>)[key]);
			}
		}
		if (++size > 262144) return false;
	}
	return true;
}

/** True when a process with this id exists. */
export function processIsAlive(pid: number): boolean {
	if (!Number.isSafeInteger(pid) || pid <= 0) return false;
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		// Signal 0 only asks whether the id is in use. Being refused permission still answers yes: the id
		// belongs to a process of another user. Every other failure means there is no such process.
		const { code } = error as NodeJS.ErrnoException;
		return code === "EPERM";
	}
}
