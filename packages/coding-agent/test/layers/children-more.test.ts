// Child scheduling validates settings, model failures and pre-start cancellation.

import { join } from "node:path";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/compat";
import { afterEach, describe, expect, it } from "vitest";
import { createChildrenFeature } from "../../src/layers/children.ts";
import { createFakeHost, testLayer } from "./support/fake-host.ts";

describe("child queue and model failures", () => {
	const cleanups: (() => Promise<void>)[] = [];
	afterEach(async () => {
		while (cleanups.length) await cleanups.pop()!();
	});
	async function setup() {
		const test = await createFakeHost();
		test.host.agentDir = join(test.dir, "agent-settings");
		const feature = createChildrenFeature(test.host);
		cleanups.push(async () => {
			await feature.dispose();
			await test.dispose();
		});
		return { ...test, feature, children: feature.forLayer(testLayer) };
	}
	it("validates section shapes and defaults a section without a limit", async () => {
		const { host } = await setup();
		for (const value of [null, [], "invalid"])
			expect(() => createChildrenFeature({ ...host, settings: { ...host.settings, section: () => value } })).toThrow(
				"must be an object",
			);
		for (const value of [0, -1, 1.5, "2"])
			expect(() =>
				createChildrenFeature({
					...host,
					settings: { ...host.settings, section: () => ({ maxConcurrent: value }) },
				}),
			).toThrow("positive integer");
		const feature = createChildrenFeature({ ...host, settings: { ...host.settings, section: () => ({}) } });
		expect(feature.forLayer(testLayer).limit()).toBe(4);
		await feature.dispose();
	});
	it("cancels queued work, preserves ownership and rejects use after disposal", async () => {
		const { children, feature } = await setup();
		const child = children.spawn({ prompt: "cancel before pump" });
		child.steer("queued direction");
		child.cancel();
		child.cancel();
		child.steer("ignored");
		expect(await child.result()).toMatchObject({ state: "cancelled" });
		expect(feature.forLayer({ ...testLayer, name: "other" }).get(child.id)).toBeUndefined();
		expect(children.get("missing")).toBeUndefined();
		expect(children.list()).toMatchObject([{ id: child.id, state: "cancelled" }]);
		await feature.dispose();
		expect(() => children.spawn({ prompt: "late" })).toThrow("disposed");
	});
	it("reports missing context and unavailable child models", async () => {
		const { host, children } = await setup();
		const feature = createChildrenFeature({ ...host, extensionContext: () => undefined });
		expect(() => feature.forLayer(testLayer).spawn({ prompt: "early" })).toThrow("before session start");
		await feature.dispose();
		expect(
			await children.spawn({ prompt: "missing", model: { provider: "absent", id: "absent" } }).result(),
		).toMatchObject({ state: "failed", error: "Child model is not available" });
	});
	it("runs a queued steering request after the initial prompt", async () => {
		const { children, faux } = await setup();
		faux.setResponses([fauxAssistantMessage("initial"), fauxAssistantMessage("steered")]);
		const child = children.spawn({ prompt: "start", instructions: "obey queued directions" });
		child.steer("queued");
		expect(await child.result()).toMatchObject({ state: "completed", text: "steered" });
		child.steer("ignored after completion");
		child.cancel();
		expect(child.state()).toBe("completed");
	});
	it("returns provider errors in the failed child result", async () => {
		const { children, faux, errors } = await setup();
		faux.setResponses([fauxAssistantMessage("", { stopReason: "error", errorMessage: "provider broke" })]);
		expect(await children.spawn({ prompt: "fail" }).result()).toMatchObject({
			state: "failed",
			error: "provider broke",
		});
		expect(errors.filter((error) => error instanceof Error && error.message === "provider broke")).toHaveLength(1);
	});
});
