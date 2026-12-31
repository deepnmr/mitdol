import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import { afterEach, describe, expect, it } from "vitest";
import { createHarness, type Harness } from "./harness.ts";

describe("AgentSession.subscribe", () => {
	const harnesses: Harness[] = [];

	afterEach(() => {
		while (harnesses.length > 0) harnesses.pop()?.cleanup();
	});

	it("delivers an event to the listeners after one that unsubscribes during it", async () => {
		const harness = await createHarness();
		harnesses.push(harness);
		const received: string[] = [];
		const unsubscribeA = harness.session.subscribe((event) => {
			if (event.type !== "agent_start") return;
			received.push("a");
			unsubscribeA();
		});
		for (const name of ["b", "c"]) {
			harness.session.subscribe((event) => {
				if (event.type === "agent_start") received.push(name);
			});
		}
		harness.setResponses([fauxAssistantMessage("one"), fauxAssistantMessage("two")]);

		await harness.session.prompt("first");
		await harness.session.prompt("second");

		expect(received).toEqual(["a", "b", "c", "b", "c"]);
	});

	it("does not deliver to a listener an earlier one unsubscribed during the event", async () => {
		const harness = await createHarness();
		harnesses.push(harness);
		const received: string[] = [];
		harness.session.subscribe((event) => {
			if (event.type !== "agent_start") return;
			received.push("a");
			unsubscribeB();
		});
		const unsubscribeB = harness.session.subscribe((event) => {
			if (event.type === "agent_start") received.push("b");
		});
		harness.setResponses([fauxAssistantMessage("one")]);

		await harness.session.prompt("first");

		expect(received).toEqual(["a"]);
	});

	it("keeps the other subscription of a listener that subscribed twice", async () => {
		const harness = await createHarness();
		harnesses.push(harness);
		let count = 0;
		const listener = (event: { type: string }) => {
			if (event.type === "agent_start") count++;
		};
		const unsubscribe = harness.session.subscribe(listener);
		harness.session.subscribe(listener);
		unsubscribe();
		unsubscribe();
		harness.setResponses([fauxAssistantMessage("one")]);

		await harness.session.prompt("first");

		expect(count).toBe(1);
	});
});
