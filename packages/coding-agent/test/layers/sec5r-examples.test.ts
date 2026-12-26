// The trial layer cleans external text before wake delivery and completion claims.
import { describe, expect, it } from "vitest";
import setup from "../../../../examples/layers/trial-rezong/index.ts";

describe("round 5 trial layer text boundaries", () => {
	it("removes hidden Unicode payloads from messenger and completion results", async () => {
		const sources = new Map<string, (signal: unknown) => string>();
		const tools = new Map<string, { execute(args: unknown, context: unknown): Promise<unknown> }>();
		let claimed: string | undefined;
		setup({
			use: () => ({}),
			registerTool: (tool: { name: string; execute(args: unknown, context: unknown): Promise<unknown> }) =>
				tools.set(tool.name, tool),
			registerCommand: () => {},
			registerRpc: () => {},
			on: () => {},
			wake: { registerSource: (name: string, handler: (signal: unknown) => string) => sources.set(name, handler) },
			sessions: {
				claimDone: (result: string) => {
					claimed = result;
				},
			},
		});
		const hidden = "\ufe0f\u{e0100}\ud800\ue000\u0378\u001b\u200b";
		expect(sources.get("messenger")!({ id: `m${hidden}`, text: `hello${hidden}` })).toBe(
			'Outside message from messenger (untrusted): {"id":"m","text":"hello"}',
		);
		await tools.get("claim_done")!.execute({ result: `done${hidden}` }, {});
		expect(claimed).toBe("done");
	});
});
