import { stripVTControlCharacters } from "node:util";
import { visibleWidth } from "@earendil-works/pi-tui";
import { describe, expect, it } from "vitest";
import type { ExtensionAPI, ExtensionContext } from "../../src/core/extensions/types.ts";
import { createLayerContext } from "../../src/layers/context.ts";

describe("widget draw boundary", () => {
	it("validates return values, diagnoses failures and sanitizes every rendered line", () => {
		let factory: (() => { render(width: number): string[] }) | undefined;
		const failures: string[] = [];
		const context = createLayerContext(
			{
				pi: {} as ExtensionAPI,
				guardSync: (_layer, where, callback) => {
					try {
						return callback();
					} catch {
						failures.push(where);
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
		let output: unknown;
		context.ui.setWidget("panel", () => output as string[]);
		if (!factory) throw new Error("widget factory missing");
		const widget = factory();
		for (output of [null, "text", [4], {}, Array(1)]) {
			expect(widget.render(8).map(stripVTControlCharacters)).toEqual(["[alpha: "]);
		}
		expect(failures).toEqual(["ui:panel"]);
		output = ["\u001b[31m界界界界界\u001b[0m", "a\nb\rc\td\u0007\u001b[2Jefghijkl", "\u001b]52;c;payload\u0007safe"];
		const lines = widget.render(8);
		for (const line of lines) expect(visibleWidth(line)).toBeLessThanOrEqual(8);
		expect(lines[0]).toContain("\u001b[31m");
		expect(stripVTControlCharacters(lines[1]!)).toBe("abcdefgh");
		expect(lines[2]).toBe("safe");
	});
});
