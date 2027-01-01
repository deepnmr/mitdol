import {
	type ChildProcess,
	type ChildProcessByStdio,
	spawn as nodeSpawn,
	spawnSync as nodeSpawnSync,
	type SpawnOptions,
	type SpawnOptionsWithStdioTuple,
	type SpawnSyncOptionsWithStringEncoding,
	type SpawnSyncReturns,
	type StdioNull,
	type StdioPipe,
} from "node:child_process";
import type { Readable } from "node:stream";
import { setImmediate } from "node:timers";
import crossSpawn from "cross-spawn";

/** How long the pipes must stay silent after `exit` before the wait ends. */
const EXIT_STDIO_GRACE_MS = 100;
/** The longest wait after `exit`, however much a background process keeps writing. */
const EXIT_STDIO_LIMIT_MS = 1000;

/** What a command's result says when `onOutputCut` was called. */
export const OUTPUT_CUT_NOTICE =
	"[The shell exited, but a background process it started was still writing here. Output from this point on is not shown; the process keeps running. Redirect its output to a file to read all of it.]";

export function spawnProcess(
	command: string,
	args: string[],
	options: SpawnOptionsWithStdioTuple<StdioNull, StdioPipe, StdioPipe>,
): ChildProcessByStdio<null, Readable, Readable>;
export function spawnProcess(command: string, args: string[], options: SpawnOptions): ChildProcess;
export function spawnProcess(command: string, args: string[], options: SpawnOptions): ChildProcess {
	return process.platform === "win32" ? crossSpawn(command, args, options) : nodeSpawn(command, args, options);
}

export function spawnProcessSync(
	command: string,
	args: string[],
	options: SpawnSyncOptionsWithStringEncoding,
): SpawnSyncReturns<string> {
	return process.platform === "win32"
		? crossSpawn.sync(command, args, options)
		: nodeSpawnSync(command, args, options);
}

export interface WaitForChildProcessOptions {
	/** Called before the wait ends at its limit, while a background process was still writing: the output stops mid-way. */
	onOutputCut?: () => void;
}

/**
 * Wait for a child process to terminate without hanging on inherited stdio handles.
 *
 * A short-lived child can `exit` while a background process it started keeps its stdout/stderr pipe open, so `close`
 * may never come. After `exit` the wait ends once the pipes are silent for a moment: each chunk restarts that moment,
 * so output written shortly after `exit` is still collected (earendil-works/pi#5303). A background process that never
 * stops writing cannot hold the wait longer than `EXIT_STDIO_LIMIT_MS`; `onOutputCut` then reports the cut.
 *
 * Pipes that are still open when the wait ends stay open, and what arrives on them is dropped (`discardOutput`).
 */
export function waitForChildProcess(child: ChildProcess, options?: WaitForChildProcessOptions): Promise<number | null> {
	return new Promise((resolve, reject) => {
		let settled = false;
		let exited = false;
		let exitCode: number | null = null;
		let silenceTimer: NodeJS.Timeout | undefined;
		let limitTimer: NodeJS.Timeout | undefined;
		let stdoutEnded = child.stdout === null;
		let stderrEnded = child.stderr === null;

		const cleanup = () => {
			clearTimeout(silenceTimer);
			clearTimeout(limitTimer);
			child.removeListener("error", onError);
			child.removeListener("exit", onExit);
			child.removeListener("close", onClose);
			child.stdout?.removeListener("end", onStdoutEnd);
			child.stderr?.removeListener("end", onStderrEnd);
			child.stdout?.removeListener("data", onData);
			child.stderr?.removeListener("data", onData);
		};

		const finalize = (code: number | null) => {
			if (settled) return;
			settled = true;
			cleanup();
			if (child.stdout) discardOutput(child.stdout);
			if (child.stderr) discardOutput(child.stderr);
			resolve(code);
		};

		const maybeFinalizeAfterExit = () => {
			if (exited && stdoutEnded && stderrEnded) finalize(exitCode);
		};

		// A timer that is late because the event loop was busy fires before the pipes are read again. The command's own
		// output may still be in them, so they get one turn of the loop first.
		const onSilence = () => {
			const timer = silenceTimer;
			setImmediate(() => {
				if (silenceTimer === timer) finalize(exitCode);
			});
		};

		const onLimit = () => {
			setImmediate(() => {
				if (settled) return;
				options?.onOutputCut?.();
				finalize(exitCode);
			});
		};

		const restartSilenceTimer = () => {
			clearTimeout(silenceTimer);
			silenceTimer = setTimeout(onSilence, EXIT_STDIO_GRACE_MS);
		};

		const onData = () => {
			if (exited) restartSilenceTimer();
		};

		const onStdoutEnd = () => {
			stdoutEnded = true;
			maybeFinalizeAfterExit();
		};

		const onStderrEnd = () => {
			stderrEnded = true;
			maybeFinalizeAfterExit();
		};

		const onError = (err: Error) => {
			if (settled) return;
			settled = true;
			cleanup();
			reject(err);
		};

		const onExit = (code: number | null) => {
			exited = true;
			exitCode = code;
			maybeFinalizeAfterExit();
			if (settled) return;
			restartSilenceTimer();
			limitTimer = setTimeout(onLimit, EXIT_STDIO_LIMIT_MS);
		};

		const onClose = (code: number | null) => {
			finalize(code);
		};

		child.stdout?.once("end", onStdoutEnd);
		child.stderr?.once("end", onStderrEnd);
		child.stdout?.on("data", onData);
		child.stderr?.on("data", onData);
		child.once("error", onError);
		child.once("exit", onExit);
		child.once("close", onClose);
	});
}

/**
 * Drop everything that still arrives on a child's output pipe. Closing the pipe instead would end a background process
 * at its next write (SIGPIPE), and leaving it unread would block that process once the pipe is full. The pipe no longer
 * keeps this process alive.
 */
function discardOutput(stream: Readable & { unref?: () => void }): void {
	if (stream.destroyed || stream.readableEnded) return;
	stream.removeAllListeners("data");
	stream.on("error", () => {});
	stream.resume();
	stream.unref?.();
}
