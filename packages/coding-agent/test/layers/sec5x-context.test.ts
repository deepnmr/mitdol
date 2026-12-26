// Untrusted layer UI metadata must remain unambiguous and bounded.
import { describe, expect, it, vi } from "vitest";
import type { ExtensionAPI, ExtensionContext } from "../../src/core/extensions/types.ts";
import { createLayerContext, RESERVED_ENTRY_TYPES } from "../../src/layers/context.ts";

describe("context metadata boundaries", () => {
	it("cleans widget diagnostic keys", () => {
		let factory!: () => { render(width: number): string[] };
		const seen: string[] = [];
		const guard = <T>(_layer: string, where: string, callback: () => T): T | undefined => {
			seen.push(where);
			try {
				return callback();
			} catch {
				return undefined;
			}
		};
		const context = createLayerContext({ pi: {} as ExtensionAPI, guardSync: guard }, "alpha", {
			ui: {
				setWidget: (_key: string, value: typeof factory) => {
					factory = value;
				},
			},
		} as unknown as ExtensionContext);
		context.ui.setWidget(`bad\x07\u202e${"x".repeat(1000)}`, () => {
			throw new Error("draw");
		});
		factory().render(80);
		expect(seen[0]).not.toMatch(/[\x07\u202e]/);
		expect(seen[0].length).toBeLessThanOrEqual(203);
	});
	it("rejects invalid entry and message types before persistence", () => {
		const appendEntry = vi.fn();
		const sendMessage = vi.fn();
		const context = createLayerContext(
			{ pi: { appendEntry, sendMessage } as unknown as ExtensionAPI, guardSync: (_l, _w, fn) => fn() },
			"alpha",
			{} as ExtensionContext,
		);
		for (const type of ["", "bad type", "bad\x07", "x".repeat(65)]) {
			expect(() => context.session.entries.append(type, {})).toThrow();
			expect(() => context.session.sendMessage({ type, text: "text" })).toThrow();
		}
		expect(appendEntry).not.toHaveBeenCalled();
		expect(sendMessage).not.toHaveBeenCalled();
	});
	it("accepts colon names and refuses every engine record name on writes", () => {
		const appendEntry = vi.fn();
		const sendMessage = vi.fn();
		const context = createLayerContext(
			{ pi: { appendEntry, sendMessage } as unknown as ExtensionAPI, guardSync: (_l, _w, fn) => fn() },
			"alpha",
			{} as ExtensionContext,
		);
		context.session.entries.append("ask-user:question", { value: 1 });
		context.session.sendMessage({ type: "owner:notification", text: "hi" });
		expect(appendEntry).toHaveBeenCalledWith("layer:alpha:ask-user:question", { value: 1 });
		expect(RESERVED_ENTRY_TYPES).toEqual([
			"layer_job",
			"layer_wake",
			"layer_watch",
			"model_fallback",
			"codemode-store",
			"pi.bug-report",
			"pi.virtual-model-state",
			"pi.share",
		]);
		for (const type of RESERVED_ENTRY_TYPES) {
			expect(() => context.session.entries.append(type, {})).toThrowError(
				expect.objectContaining({ code: "LAYER_INVALID_REGISTRATION" }),
			);
			expect(() => context.session.sendMessage({ type, text: "hi" })).toThrowError(
				expect.objectContaining({ code: "LAYER_INVALID_REGISTRATION" }),
			);
		}
	});
	it("refuses options that become duplicates after cleaning", async () => {
		const select = vi.fn();
		const context = createLayerContext({ pi: {} as ExtensionAPI, guardSync: (_l, _w, fn) => fn() }, "alpha", {
			ui: { select },
		} as unknown as ExtensionContext);
		await expect(context.ui.select("choose", ["same", "same\x07"])).rejects.toThrow("distinct");
		expect(select).not.toHaveBeenCalled();
	});
	it("keeps only bounded http https and file hyperlinks", () => {
		let lines: string[] = [];
		const context = createLayerContext({ pi: {} as ExtensionAPI, guardSync: (_l, _w, fn) => fn() }, "alpha", {
			ui: {
				setWidget: (_key: string, value: string[]) => {
					lines = value;
				},
			},
		} as unknown as ExtensionContext);
		for (const uri of [
			"ssh://example.invalid",
			"javascript:alert(1)",
			`https://example.invalid/${"x".repeat(2100)}`,
		]) {
			context.ui.setWidget("link", [`\x1b]8;;${uri}\x07label\x1b]8;;\x07`]);
			expect(lines[0]).not.toContain(uri);
		}
		for (const uri of ["https://example.invalid", "http://example.invalid", "file:///tmp/example"]) {
			context.ui.setWidget("link", [`\x1b]8;;${uri}\x07label\x1b]8;;\x07`]);
			expect(lines[0]).toContain(uri);
		}
	});
});
