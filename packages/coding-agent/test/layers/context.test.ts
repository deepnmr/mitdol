// What a layer sees of the session and screen: keys carry the layer's name, a failing draw function is
// contained, records are filtered to the layer, and an unknown model is refused.

import { describe, expect, it } from "vitest";
import type { ExtensionAPI, ExtensionContext } from "../../src/core/extensions/types.ts";
import { createLayerContext, layerEntryType } from "../../src/layers/context.ts";
import { LayerError } from "../../src/layers/errors.ts";

type WidgetFactory = () => { render(width: number): readonly string[] };

function fixture(branch: unknown[] = []) {
	const calls: {
		status: [string, string | undefined][];
		widgets: Map<string, unknown>;
		appended: [string, unknown][];
		failures: string[];
	} = { status: [], widgets: new Map(), appended: [], failures: [] };
	const models = [{ provider: "known", id: "one" }];
	const pi = {
		appendEntry: (type: string, data: unknown) => calls.appended.push([type, data]),
		setModel: async (model: { id: string }) => model.id === "one",
	} as unknown as ExtensionAPI;
	const context = {
		mode: "rpc",
		hasUI: true,
		cwd: "/work",
		signal: undefined,
		model: models[0],
		ui: {
			setStatus: (key: string, text: string | undefined) => calls.status.push([key, text]),
			setWidget: (key: string, content: unknown) => calls.widgets.set(key, content),
		},
		sessionManager: { getBranch: () => branch },
		modelRegistry: {
			getAvailable: () => models,
			find: (provider: string, id: string) => models.find((model) => model.provider === provider && model.id === id),
		},
	} as unknown as ExtensionContext;
	const layerContext = createLayerContext(
		{
			pi,
			guardSync: (_layer, where, callback) => {
				try {
					return callback();
				} catch {
					calls.failures.push(where);
					return undefined;
				}
			},
		},
		"alpha",
		context,
	);
	return { calls, layerContext };
}

describe("createLayerContext", () => {
	it("ignores malformed custom entry types from saved session data", () => {
		const { layerContext } = fixture([
			{ type: "custom", id: "missing", timestamp: "t" },
			{ type: "custom", customType: 42, id: "number", timestamp: "t" },
			{ type: "custom", customType: "layer:alpha:note", id: "valid", timestamp: "t", data: 1 },
		]);
		expect(layerContext.session.entries.list()).toEqual([{ id: "valid", type: "note", timestamp: "t", data: 1 }]);
	});
	it("prefixes status and widget keys with the layer name", () => {
		const { calls, layerContext } = fixture();
		layerContext.ui.setStatus("state", "busy");
		layerContext.ui.setWidget("panel", ["one", "two"]);
		expect(calls.status).toEqual([["alpha:state", "busy"]]);
		expect(calls.widgets.get("alpha:panel")).toEqual(["one", "two"]);
	});

	it("contains a draw function that throws: one fallback line, the failure reported, later draws still tried", () => {
		const { calls, layerContext } = fixture();
		let draws = 0;
		layerContext.ui.setWidget("panel", (width) => {
			draws++;
			if (draws === 1) throw new Error("render boom");
			return [`width ${width}`];
		});
		const component = (calls.widgets.get("alpha:panel") as WidgetFactory)();
		expect(component.render(40)).toEqual(["[alpha: widget panel failed]"]);
		expect(calls.failures).toEqual(["ui:panel"]);
		expect(component.render(40)).toEqual(["width 40"]);
	});

	it("stores records under the layer's own type and lists only its own, by type", () => {
		const entry = (customType: string, data: unknown, id: string) => ({
			type: "custom",
			customType,
			data,
			id,
			timestamp: "t",
		});
		const { calls, layerContext } = fixture([
			entry(layerEntryType("alpha", "note"), 1, "a"),
			entry(layerEntryType("beta", "note"), 2, "b"),
			entry(layerEntryType("alpha", "other"), 3, "c"),
			{ type: "message", id: "m", message: { role: "user", content: "hi" } },
		]);
		layerContext.session.entries.append("note", { value: 9 });
		expect(calls.appended).toEqual([["layer:alpha:note", { value: 9 }]]);
		expect(layerContext.session.entries.list().map((record) => [record.type, record.data])).toEqual([
			["note", 1],
			["other", 3],
		]);
		expect(layerContext.session.entries.list("note").map((record) => record.id)).toEqual(["a"]);
		expect(layerContext.session.messages()).toEqual([{ role: "user", text: "hi", model: undefined }]);
	});

	it("switches to a known model and refuses an unknown one with LAYER_MODEL_NOT_FOUND", async () => {
		const { layerContext } = fixture();
		await expect(layerContext.session.model.set({ provider: "known", id: "one" })).resolves.toBeUndefined();
		const refusal = layerContext.session.model.set({ provider: "known", id: "missing" });
		await expect(refusal).rejects.toBeInstanceOf(LayerError);
		await expect(refusal).rejects.toMatchObject({ code: "LAYER_MODEL_NOT_FOUND" });
		expect(layerContext.session.model.current()).toEqual({ provider: "known", id: "one" });
		expect(layerContext.session.model.list()).toEqual([{ provider: "known", id: "one" }]);
	});
});
