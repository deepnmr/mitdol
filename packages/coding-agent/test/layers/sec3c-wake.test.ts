// Round-three signal spool regressions.
import { existsSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createWakeFeature, wakeInboxDir } from "../../src/layers/wake.ts";
import { eventUntil, fixture, layer } from "./support/sec3c-host.ts";

describe("sec3c wake", () => {
	it("delivers both good files around malformed and oversized files, selects known fields, and expires answers", async () => {
		const test = fixture();
		const feature = createWakeFeature(test.host);
		const folder = wakeInboxDir(test.dir, "test-session");
		feature.start();
		await feature.dispose();
		const seen: unknown[] = [];
		feature.forLayer(layer).registerSource("mail", (signal) => {
			seen.push(signal);
			test.events.emit("signal");
			return signal.text;
		});
		writeFileSync(
			join(folder, "1.signal"),
			JSON.stringify({ source: "mail", id: "one", text: "one", extra: "not forwarded" }),
		);
		writeFileSync(join(folder, "2.signal"), "bad JSON");
		writeFileSync(
			join(folder, "3.signal"),
			JSON.stringify({ source: "mail", id: "large", text: "x", extra: "x".repeat(70000) }),
		);
		writeFileSync(join(folder, "4.signal"), JSON.stringify({ source: "mail", id: "two", text: "two" }));
		writeFileSync(join(folder, "5.signal"), JSON.stringify({ source: "unknown", id: "reject", text: "secret" }));
		const old = join(folder, "0-old.answer");
		writeFileSync(old, "accepted");
		utimesSync(old, new Date(0), new Date(0));
		try {
			const done = eventUntil(test.events, "signal", () => seen.length === 2);
			feature.start();
			await done;
			await feature.dispose();
			expect(seen).toMatchObject([{ id: "one" }, { id: "two" }]);
			expect(seen[0]).not.toHaveProperty("extra");
			expect(test.ledger.list("signal")).toHaveLength(2);
			expect(existsSync(old)).toBe(false);
			expect(existsSync(join(folder, "2.signal"))).toBe(false);
		} finally {
			await feature.dispose();
			test.cleanup();
		}
	});
});
