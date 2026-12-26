// Busy and timed-out pattern checks do not discard later lines from a command watch.
import { describe, expect, it } from "vitest";
import { createWatchMatcher } from "../../src/layers/watch-matcher.ts";

describe("round 5 watch matcher continuity", () => {
	it("handles more than one queue of lines without stopping", async () => {
		const lines: string[] = [];
		const failures: Error[] = [];
		const matcher = createWatchMatcher(
			"READY",
			(line) => lines.push(line),
			(error) => failures.push(error),
		);
		try {
			await Promise.all(Array.from({ length: 300 }, (_, index) => matcher.match(index === 299 ? "READY" : "skip")));
			await matcher.drain();
			expect(lines).toEqual(["READY"]);
			expect(failures).toEqual([]);
		} finally {
			matcher.dispose();
		}
	});
	it("continues on a fresh worker after a single line times out", async () => {
		const lines: string[] = [];
		const failures: Error[] = [];
		const matcher = createWatchMatcher(
			"(a+)+$|READY",
			(line) => lines.push(line),
			(error) => failures.push(error),
		);
		try {
			await matcher.match(`${"a".repeat(900)}!`);
			await matcher.match("READY");
			await matcher.drain();
			expect(failures).toHaveLength(1);
			expect(lines).toEqual(["READY"]);
		} finally {
			matcher.dispose();
		}
	});
});
