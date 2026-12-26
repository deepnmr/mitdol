import { describe, expect, it } from "vitest";
import type { ExtensionAPI, ExtensionContext } from "../../src/core/extensions/types.ts";
import { createLayerContext } from "../../src/layers/context.ts";

describe("layer screen text", () => {
	it("cleans every plain UI string and static widget and preserves selection identity", async () => {
		const seen: unknown[][] = [];
		const ui = Object.fromEntries(
			["notify", "setStatus", "setWidget", "setTitle", "select", "confirm", "input"].map((name) => [
				name,
				(...args: unknown[]) => {
					seen.push(args);
					return name === "select" ? (args[1] as string[])[0] : undefined;
				},
			]),
		);
		const context = createLayerContext(
			{ pi: {} as ExtensionAPI, guardSync: (_layer, _where, callback) => callback() },
			"alpha",
			{ ui } as unknown as ExtensionContext,
		);
		const dirty = "a\x07\x9b\u202e\u200b";
		context.ui.notify(dirty);
		context.ui.setStatus("state", dirty);
		context.ui.setWidget("static", [dirty]);
		context.ui.setTitle(dirty);
		expect(await context.ui.select(dirty, [dirty])).toBe(dirty);
		await context.ui.confirm(dirty, dirty);
		await context.ui.input(dirty, dirty);
		expect(seen).toEqual([
			["a", undefined],
			["alpha:state", "a"],
			["alpha:static", ["a"], undefined],
			["a"],
			["a", ["a"]],
			["a", "a"],
			["a", "a"],
		]);
	});
	it("rejects OSC hyperlinks containing C1 terminal controls", () => {
		let lines: string[] | undefined;
		const context = createLayerContext(
			{ pi: {} as ExtensionAPI, guardSync: (_layer, _where, callback) => callback() },
			"alpha",
			{
				ui: {
					setWidget: (_key: string, value: string[]) => {
						lines = value;
					},
				},
			} as unknown as ExtensionContext,
		);
		context.ui.setWidget("links", ["\x1b]8;;https://example.invalid/\x9c\x9d52;c;evil\x07safe"]);
		expect(lines).toEqual(["safe"]);
	});
	it("records a draw failure once until a successful repaint", () => {
		let factory: (() => { render(width: number): string[] }) | undefined;
		let failures = 0;
		let throws = true;
		const context = createLayerContext(
			{
				pi: {} as ExtensionAPI,
				guardSync: (_layer, _where, callback) => {
					try {
						return callback();
					} catch {
						failures++;
						return undefined;
					}
				},
			},
			"alpha",
			{
				ui: {
					setWidget: (_key: string, value: typeof factory) => {
						factory = value;
					},
				},
			} as unknown as ExtensionContext,
		);
		context.ui.setWidget("draw", () => {
			if (throws) throw new Error("draw");
			return ["ok"];
		});
		const widget = factory!();
		widget.render(80);
		widget.render(80);
		expect(failures).toBe(1);
		throws = false;
		expect(widget.render(80)).toEqual(["ok"]);
		throws = true;
		widget.render(80);
		expect(failures).toBe(2);
	});
});
