// A per-line worker error must not end the standing watch.
// vitest: isolated (worker transport is mocked for deterministic runtime-error coverage)
import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";

vi.mock("node:worker_threads", () => ({
	Worker: class extends EventEmitter {
		constructor() {
			super();
			queueMicrotask(() => this.emit("online"));
		}
		postMessage(line: string) {
			queueMicrotask(() =>
				this.emit(
					"message",
					line === "first"
						? { kind: "problem", message: "line evaluation failed" }
						: { kind: "result", matches: true },
				),
			);
		}
		terminate() {
			return Promise.resolve(0);
		}
	},
}));

import { createWatchMatcher } from "../../src/layers/watch-matcher.ts";

describe("round 6 per-line matcher errors", () => {
	it("reports a failed line and still matches the following line", async () => {
		const lines: string[] = [];
		const problems: Error[] = [];
		const stopped = vi.fn();
		const matcher = createWatchMatcher(
			"READY",
			(line) => lines.push(line),
			(error) => problems.push(error),
			stopped,
		);
		try {
			await matcher.match("first");
			await matcher.match("READY");
			await matcher.drain();
			expect(lines).toEqual(["READY"]);
			expect(problems.map((error) => error.message)).toEqual(["line evaluation failed"]);
			expect(stopped).not.toHaveBeenCalled();
		} finally {
			matcher.dispose();
		}
	});
});
