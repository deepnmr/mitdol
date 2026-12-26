import { describe, expect, it } from "vitest";
import setup from "../../../../examples/layers/trial-rezong/index.ts";

describe("example untrusted inputs", () => {
	it("uses literal watch matching and rejects invisible-only messenger values", () => {
		const sources = new Map<string, (signal: unknown) => string>();
		const requests = new Map<string, (params: unknown) => unknown>();
		let pattern = "";
		setup({
			use: () => ({}),
			registerTool: () => {},
			registerCommand: () => {},
			on: () => {},
			registerRpc: (name: string, handler: (params: unknown) => unknown) => requests.set(name, handler),
			wake: { registerSource: (name: string, handler: (signal: unknown) => string) => sources.set(name, handler) },
			watch: {
				command: (spec: { pattern: string }) => {
					pattern = spec.pattern;
					return { id: "w" };
				},
			},
		});
		requests.get("watch_command")!({ title: "watch", command: "echo", pattern: "(a|aa)*$" });
		expect(new RegExp(pattern).test("(a|aa)*$")).toBe(true);
		expect(new RegExp(pattern).test("aaaaaaaa!")).toBe(false);
		const messenger = sources.get("messenger")!;
		expect(messenger({ id: "m\u200b\u2028", text: "hello\u2029\u{e0001}" })).toBe(
			'Outside message from messenger (untrusted): {"id":"m","text":"hello"}',
		);
		expect(() => messenger({ id: "m", text: "\u200b\ufeff" })).toThrow();
	});
});
