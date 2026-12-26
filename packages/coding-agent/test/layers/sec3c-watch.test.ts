// Round-three standing watch regressions.
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createWatchFeature } from "../../src/layers/watch.ts";
import { eventUntil, fixture, layer } from "./support/sec3c-host.ts";

describe("sec3c watch", () => {
	it("stops invalid replay rows and keeps arming later rows", async () => {
		const test = fixture();
		test.host.emitOutput = () => {};
		const feature = createWatchFeature(test.host);
		for (const [id, data] of [
			["bad", { kind: "file", spec: { title: "bad", path: "relative", event: "create" } }],
			[
				"missing",
				{ kind: "file", spec: { title: "gone", path: join(test.dir, "missing", "file"), event: "create" } },
			],
			[
				"good",
				{
					kind: "command",
					spec: {
						title: "good",
						command: process.execPath,
						cwd: test.dir,
						args: ["-e", "console.log('READY')"],
						pattern: "READY",
					},
				},
			],
		] as const)
			test.ledger.add({ id, kind: "watch", layer: layer.name, title: id, state: "running", data });
		try {
			feature.start();
			expect(test.ledger.get("bad")?.state).toBe("stopped");
			expect(test.ledger.get("missing")?.state).toBe("stopped");
			expect(test.ledger.get("good")?.state).toBe("stopped");
			expect(test.report).toHaveBeenCalled();
		} finally {
			await feature.dispose();
			test.cleanup();
		}
	});
	it("bounds and cleans command lines before matching and limits deliveries", async () => {
		const test = fixture();
		const feature = createWatchFeature(test.host);
		try {
			const done = eventUntil(
				test.events,
				"message",
				() =>
					test.ledger.get(test.ledger.list("watch")[0]?.id ?? "")?.state === "fired" ||
					test.sendMessage.mock.calls.length >= 61,
			);
			feature.forLayer(layer).command({
				title: "bounded",
				cwd: test.dir,
				command: process.execPath,
				args: ["-e", "console.log('a'.repeat(200000)+'EVIL'); for(let i=0;i<100;i++)console.log('\\x1bREADY')"],
				pattern: "READY|EVIL",
			});
			await done;
			// 60 matching lines, then one "suppressed" count, then the exit notice, which is never rate limited.
			expect(test.sendMessage.mock.calls.length).toBeLessThanOrEqual(62);
			expect(JSON.stringify(test.sendMessage.mock.calls)).not.toContain("EVIL");
			// Matching uses cleaned text, while layers retain the original bounded command line.
			expect(JSON.stringify(test.sendMessage.mock.calls)).toContain("\\u001bREADY");
		} finally {
			await feature.dispose();
			test.cleanup();
		}
	});
});
