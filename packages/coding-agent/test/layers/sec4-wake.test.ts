import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createWakeFeature, wakeInboxDir } from "../../src/layers/wake.ts";
import { eventUntil, fixture, layer } from "./support/sec3c-host.ts";

describe("wake source acceptance", () => {
	it("rejects invalid handler values without recording or claiming their signal id", async () => {
		const test = fixture();
		const feature = createWakeFeature(test.host);
		const folder = wakeInboxDir(test.dir, "test-session");
		feature.start();
		await feature.dispose();
		feature.forLayer(layer).registerSource("mail", () => false as unknown as null);
		writeFileSync(join(folder, "first.signal"), JSON.stringify({ source: "mail", id: "same", text: "unchecked" }));
		try {
			feature.start();
			await feature.dispose();
			expect(test.ledger.claimed("signal:mail:same")).toBe(false);
			expect(test.ledger.list("signal")).toEqual([]);
			expect(test.sendMessage).not.toHaveBeenCalled();
		} finally {
			await feature.dispose();
			test.cleanup();
		}
	});
	it("stores only accepted original signal text", async () => {
		const test = fixture();
		const feature = createWakeFeature(test.host);
		const folder = wakeInboxDir(test.dir, "test-session");
		feature.start();
		await feature.dispose();
		feature.forLayer(layer).registerSource("mail", () => "accepted");
		writeFileSync(join(folder, "signal.signal"), JSON.stringify({ source: "mail", id: "one", text: "\u001bhidden" }));
		try {
			const done = eventUntil(test.events, "message", () => test.sendMessage.mock.calls.length === 1);
			feature.start();
			await done;
			await feature.dispose();
			expect(test.ledger.list("signal")[0]?.data).toMatchObject({ text: "\u001bhidden" });
			expect(test.ledger.claimed("signal:mail:one")).toBe(true);
		} finally {
			await feature.dispose();
			test.cleanup();
		}
	});
});
