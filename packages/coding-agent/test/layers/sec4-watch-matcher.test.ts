import { describe, expect, it } from "vitest";
import { createWatchMatcher } from "../../src/layers/watch-matcher.ts";

describe("bounded worker pattern matching", () => {
	it("terminates catastrophic backtracking while leaving the engine event loop responsive", async () => {
		let rejectFailure!: (error: Error) => void;
		const failure = new Promise<Error>((resolve) => {
			rejectFailure = resolve;
		});
		const matcher = createWatchMatcher("(a+)+$", () => {}, rejectFailure);
		try {
			matcher.match(`${"a".repeat(900)}!`);
			await new Promise<void>((resolve) => setImmediate(resolve));
			expect((await failure).message).toContain("execution limit");
			await matcher.drain();
		} finally {
			matcher.dispose();
		}
	});
	it("preserves supported regular expressions and ordered matches", async () => {
		const lines: string[] = [];
		const matcher = createWatchMatcher(
			"^READY [0-9]+$",
			(line) => lines.push(line),
			(error) => {
				throw error;
			},
		);
		try {
			matcher.match("ignored");
			matcher.match("READY 1");
			matcher.match("READY 2");
			await matcher.drain();
			expect(lines).toEqual(["READY 1", "READY 2"]);
		} finally {
			matcher.dispose();
		}
	});
});
