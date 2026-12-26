// Backtracking expressions run off the engine event loop, with bounded queue and execution time.
import { Worker } from "node:worker_threads";

const QUEUE_LIMIT = 256;
const LINE_TIME_LIMIT_MS = 100;

/**
 * Creates a bounded asynchronous matcher for one command watch. A full queue makes `match` wait (the caller
 * pauses its input) instead of dropping lines; a line that exceeds the time limit is skipped and reported through
 * `problem`, and matching continues on a fresh worker. Only a worker that cannot run at all calls `stopped`.
 */
export function createWatchMatcher(
	pattern: string,
	matched: (line: string) => void,
	problem: (error: Error) => void,
	stopped: (error: Error) => void = () => {},
): { match(line: string, original?: string): Promise<void>; drain(): Promise<void>; dispose(): void } {
	let worker: Worker;
	let queue: { line: string; original: string }[] = [];
	let room: (() => void)[] = [];
	let current: { line: string; original: string } | undefined;
	let disposed = false;
	let ready = false;
	let timer: NodeJS.Timeout | undefined;
	let drained: (() => void)[] = [];
	const finish = () => {
		for (const resolve of drained) resolve();
		drained = [];
	};
	const release = () => {
		if (room.length > 0 && queue.length < QUEUE_LIMIT) room.shift()!();
	};
	// Lines enter the queue one after another, so waiting for room never changes their order.
	let tail: Promise<void> = Promise.resolve();
	const dispose = () => {
		disposed = true;
		clearTimeout(timer);
		queue = [];
		current = undefined;
		void worker.terminate();
		for (const resolve of room) resolve();
		room = [];
		finish();
	};
	const next = () => {
		if (disposed || !ready || current !== undefined) return;
		current = queue.shift();
		release();
		if (current === undefined) {
			finish();
			return;
		}
		const { line } = current;
		timer = setTimeout(() => {
			// Only this line is given up: the worker running it is replaced and the queue goes on.
			problem(new Error(`watch pattern exceeded its ${LINE_TIME_LIMIT_MS} ms execution limit; one line skipped`));
			current = undefined;
			ready = false;
			void worker.terminate();
			start();
		}, LINE_TIME_LIMIT_MS);
		worker.postMessage(line);
	};
	const start = () => {
		const own = new Worker(
			`const {parentPort,workerData}=require('node:worker_threads');const pattern=new RegExp(workerData);parentPort.on('message',line=>{try{parentPort.postMessage({kind:'result',matches:pattern.test(line)})}catch(error){parentPort.postMessage({kind:'problem',message:error instanceof Error?error.message:'watch line evaluation failed'})}});`,
			{ eval: true, workerData: pattern },
		);
		worker = own;
		own.on("message", (result: { kind: "result"; matches: boolean } | { kind: "problem"; message: string }) => {
			if (own !== worker || disposed) return;
			clearTimeout(timer);
			if (result.kind === "problem") problem(new Error(result.message));
			else if (result.matches && current !== undefined) matched(current.original);
			current = undefined;
			next();
		});
		own.on("error", (error) => {
			if (own !== worker || disposed) return;
			dispose();
			stopped(error);
		});
		own.once("online", () => {
			if (own !== worker) return;
			ready = true;
			next();
		});
	};
	start();
	return {
		match(line, original = line) {
			tail = tail.then(async () => {
				while (!disposed && queue.length >= QUEUE_LIMIT) await new Promise<void>((resolve) => room.push(resolve));
				if (disposed) return;
				queue.push({ line, original });
				next();
			});
			return tail;
		},
		drain: () =>
			tail.then(() =>
				disposed || (current === undefined && queue.length === 0)
					? undefined
					: new Promise<void>((resolve) => drained.push(resolve)),
			),
		dispose,
	};
}
