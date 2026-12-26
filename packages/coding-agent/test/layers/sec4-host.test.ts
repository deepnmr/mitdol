// vitest: isolated (host process callback ownership and registries)
import { describe, expect, it } from "vitest";
import type { ToolCallEvent } from "../../src/core/extensions/types.ts";
import { liveLayerStatuses } from "../../src/layers/host.ts";
import { hostSession } from "./support/host-session.ts";

describe("layer hook failure boundaries", () => {
	it("blocks failing tool hooks without letting model-controlled failures quarantine them", async () => {
		const host = await hostSession(
			[
				{
					name: "guard",
					code: `export default api => { api.on("tool_call", () => { throw new Error("bad input") }); }`,
				},
			],
			{ layers: { quarantineAfter: 1 } },
		);
		try {
			for (let index = 0; index < 3; index++)
				expect(
					await host.session.extensionRunner.emitToolCall({
						type: "tool_call",
						toolCallId: "x",
						toolName: "bash",
						input: { command: "echo x" },
					} as ToolCallEvent),
				).toMatchObject({ block: true });
			expect(liveLayerStatuses().find((status) => status.source === host.paths[0])?.state).toBe("mounted");
			expect(host.records.filter((record) => record.code === "LAYER_QUARANTINED")).toHaveLength(0);
		} finally {
			await host.close();
		}
	});
	it("withholds unverified tool results and context after a hook fails", async () => {
		const host = await hostSession([
			{
				name: "guard",
				code: `export default api => { api.on("tool_result", () => { throw new Error("result") }); api.on("context", () => { throw new Error("context") }); }`,
			},
		]);
		try {
			const result = await host.session.extensionRunner.emitToolResult({
				type: "tool_result",
				toolCallId: "x",
				toolName: "read",
				input: { path: "x" },
				content: [{ type: "text", text: "unchecked payload" }],
				details: undefined,
				isError: false,
			});
			expect(result).toMatchObject({
				isError: true,
				content: [{ type: "text", text: expect.stringContaining("withheld") }],
			});
		} finally {
			await host.close();
		}
	});
	it("keeps quarantined tool guards closed", async () => {
		const host = await hostSession(
			[
				{
					name: "guard",
					code: `export default api => { api.on("before_agent_start", () => { throw new Error("own failure") }); api.on("tool_call", () => undefined); }`,
				},
			],
			{ layers: { quarantineAfter: 1 } },
		);
		try {
			await host.prompt();
			expect(
				await host.session.extensionRunner.emitToolCall({
					type: "tool_call",
					toolCallId: "x",
					toolName: "bash",
					input: { command: "echo x" },
				} as ToolCallEvent),
			).toMatchObject({ block: true });
		} finally {
			await host.close();
		}
	});
});
