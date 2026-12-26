// Boundary checks for wake metadata, ownership and display text.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createWakeFeature, deliverWake, outsideText, wakeInboxDir } from "../../src/layers/wake.ts";
import { eventUntil, fixture, layer } from "./support/sec3c-host.ts";

describe("round 6 wake boundaries", () => {
	it("redelivers the stored handler result even when the spool filename changes", async () => {
		const test = fixture();
		const feature = createWakeFeature(test.host);
		try {
			feature.forLayer(layer).registerSource("mail", () => "reviewed");
			test.ledger.add({
				id: "signal:original.signal",
				kind: "signal",
				layer: layer.name,
				title: "mail",
				state: "accepted",
				data: {
					source: "mail",
					id: "one",
					text: "original",
					delivered: "reviewed",
					receivedAt: new Date().toISOString(),
				},
			});
			test.ledger.claim("signal:mail:one:delivering");
			feature.start();
			const delivered = eventUntil(test.events, "message", () => test.sendMessage.mock.calls.length > 0);
			writeFileSync(
				join(wakeInboxDir(test.dir, "test-session"), "different.signal"),
				JSON.stringify({ source: "mail", id: "one", text: "original" }),
			);
			await delivered;
			expect(test.sendMessage).toHaveBeenCalledWith(
				expect.objectContaining({ content: "reviewed" }),
				expect.anything(),
			);
		} finally {
			await feature.dispose();
			test.cleanup();
		}
	});
	it("reserves redelivery metadata for the engine", () => {
		const test = fixture();
		try {
			deliverWake(test.host, "layer_wake", "original", { redeliveryNote: "outside", extra: "kept" });
			expect(test.sendMessage).toHaveBeenCalledWith(
				expect.objectContaining({
					content: "original",
					details: { extra: "kept", untrustedOutsideData: true },
				}),
				expect.anything(),
			);
		} finally {
			test.cleanup();
		}
	});
	it("never splits a Unicode character at the outside text boundary", () => {
		const text = outsideText(`${"a".repeat(15999)}\u{1f600}tail`);
		expect(text).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/u);
	});
	it.each([0, -1, 1.5])("reclaims an invalid owner pid %s", async (pid) => {
		const test = fixture();
		const feature = createWakeFeature(test.host);
		try {
			feature.start();
			await feature.dispose();
			const inbox = wakeInboxDir(test.dir, "test-session");
			writeFileSync(join(inbox, "owner.json"), JSON.stringify({ pid }));
			feature.start();
			expect(JSON.parse(readFileSync(join(inbox, "owner.json"), "utf8"))).toMatchObject({
				pid: process.pid,
				nonce: expect.any(String),
				ready: expect.any(String),
			});
		} finally {
			await feature.dispose();
			test.cleanup();
		}
	});
	it("does not recursively delete unexpected directories during spool cleanup", async () => {
		const test = fixture();
		const feature = createWakeFeature(test.host);
		try {
			feature.start();
			await feature.dispose();
			const directory = join(wakeInboxDir(test.dir, "test-session"), `${"x".repeat(201)}.signal`);
			mkdirSync(directory);
			writeFileSync(join(directory, "retained"), "owned elsewhere");
			feature.start();
			await feature.dispose();
			expect(readFileSync(join(directory, "retained"), "utf8")).toBe("owned elsewhere");
		} finally {
			await feature.dispose();
			test.cleanup();
		}
	});
});
