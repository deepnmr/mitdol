// A layer the settings name as required: while it is not there, no tool call runs.
// vitest: isolated (the host installs a process rejection listener and owns live host and folder registries)

import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/compat";
import { afterEach, describe, expect, it, vi } from "vitest";
import { hostSession } from "./support/host-session.ts";

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
	while (cleanups.length > 0) await cleanups.pop()?.();
	vi.unstubAllEnvs();
});

const worker = {
	name: "worker",
	code: `export default api => {
		api.registerTool({ name: "work", description: "does work", parameters: { type: "object", properties: {} },
			execute: async () => { api.emit("worked", null); return { content: [{ type: "text", text: "worked" }] }; } });
	}`,
};

/** One prompt in which the model calls the worker's tool; returns the tool result the model received. */
async function callWork(host: Awaited<ReturnType<typeof hostSession>>): Promise<string> {
	host.faux.setResponses([
		fauxAssistantMessage(fauxToolCall("work", {}), { stopReason: "toolUse" }),
		fauxAssistantMessage("done"),
	]);
	await host.session.prompt("do the work");
	const result = host.session.messages.findLast((message) => message.role === "toolResult");
	return result === undefined ? "" : result.content.map((part) => (part.type === "text" ? part.text : "")).join("");
}

describe("layers.required", () => {
	it("refuses every tool call when a required layer's setup failed", async () => {
		const host = await hostSession(
			[worker, { name: "guard", code: `export default () => { throw new Error("guard could not start"); }` }],
			{ layers: { required: ["guard"] } },
		);
		cleanups.push(host.close);
		const received = await callWork(host);
		expect(received).toContain("the required layer guard is not mounted");
		expect(host.records.filter((record) => record.name === "worked")).toHaveLength(0);
	});

	it("refuses every tool call when a required layer is not installed at all", async () => {
		const host = await hostSession([worker], { layers: { required: ["absent-guard"] } });
		cleanups.push(host.close);
		expect(await callWork(host)).toContain("the required layer absent-guard is not mounted");
		expect(host.records.filter((record) => record.name === "worked")).toHaveLength(0);
	});

	it("refuses tool calls once a required layer is quarantined", async () => {
		const host = await hostSession(
			[
				worker,
				{
					name: "guard",
					code: `export default api => { api.on("turn_start", () => { throw new Error("guard hook broke"); }); }`,
				},
			],
			{ layers: { required: ["guard"], quarantineAfter: 1 } },
		);
		cleanups.push(host.close);
		// The first turn's hook failure quarantines the guard before the tool call of that same turn.
		expect(await callWork(host)).toContain("the required layer guard is quarantined");
		expect(host.records.filter((record) => record.name === "worked")).toHaveLength(0);
	});

	it("lets tool calls through when the required layer is mounted and healthy", async () => {
		const host = await hostSession([worker, { name: "guard", code: "export default () => {}" }], {
			layers: { required: ["guard"] },
		});
		cleanups.push(host.close);
		expect(await callWork(host)).toBe("worked");
		expect(host.records.filter((record) => record.name === "worked")).toHaveLength(1);
	});
});
