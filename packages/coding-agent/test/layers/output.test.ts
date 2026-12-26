// Output listeners and RPC dispatchers connect and disconnect independently.
import { describe, expect, it } from "vitest";
import type { LayerOutputRecord } from "../../src/layers/host-services.ts";
import {
	dispatchLayerRpc,
	parseLayerRpcRequest,
	publishLayerOutput,
	registerLayerRpcDispatcher,
	subscribeLayerOutput,
} from "../../src/layers/output.ts";

describe("layer output subscriptions", () => {
	it("delivers the original record to each listener until it unsubscribes", () => {
		const first: LayerOutputRecord[] = [];
		const second: LayerOutputRecord[] = [];
		const offFirst = subscribeLayerOutput((record) => first.push(record));
		const offSecond = subscribeLayerOutput((record) => second.push(record));
		try {
			const record = { type: "layer_event", layer: "sample", name: "ready", data: 1 };
			publishLayerOutput(record);
			expect(first[0]).toBe(record);
			expect(second[0]).toBe(record);
			offFirst();
			offFirst();
			publishLayerOutput(record);
			expect(first).toHaveLength(1);
			expect(second).toHaveLength(2);
		} finally {
			offFirst();
			offSecond();
		}
	});
});

describe("RPC dispatch chain", () => {
	it("falls through unknown hosts and returns the first answer until removed", async () => {
		const request = { layer: "output-test", method: "echo", params: [1] };
		const calls: string[] = [];
		const offUnknown = registerLayerRpcDispatcher(async () => {
			calls.push("unknown");
			return undefined;
		});
		const offFirst = registerLayerRpcDispatcher(async (received) => {
			calls.push("first");
			return { kind: "ok", data: received.params };
		});
		const offSecond = registerLayerRpcDispatcher(async () => {
			calls.push("second");
			return { kind: "error", message: "second" };
		});
		try {
			expect(await dispatchLayerRpc(request)).toEqual({ kind: "ok", data: [1] });
			expect(calls).toEqual(["unknown", "first"]);
			offFirst();
			expect(await dispatchLayerRpc(request)).toEqual({ kind: "error", message: "second" });
		} finally {
			offUnknown();
			offFirst();
			offSecond();
		}
		expect(await dispatchLayerRpc(request)).toEqual({
			kind: "error",
			message: "no layer output-test with RPC method echo",
		});
	});
	it("propagates a dispatcher's rejection", async () => {
		const off = registerLayerRpcDispatcher(async () => {
			throw new Error("dispatcher failed");
		});
		try {
			await expect(dispatchLayerRpc({ layer: "test", method: "fail", params: null })).rejects.toThrow(
				"dispatcher failed",
			);
		} finally {
			off();
		}
	});
});

describe("RPC wire boundary", () => {
	it.each([
		null,
		undefined,
		1,
		"request",
		{},
		[],
		{ type: "other", layer: "a", method: "b" },
		{ type: "layer_request", layer: 1, method: "b" },
		{ type: "layer_request", layer: "a", method: false },
	])("rejects malformed input %j", (input) => {
		expect(parseLayerRpcRequest(input)).toBeUndefined();
	});
	it("preserves params and accepts omitted params", () => {
		const params = { text: "hello" };
		expect(parseLayerRpcRequest({ type: "layer_request", layer: "a", method: "b", params })).toEqual({
			layer: "a",
			method: "b",
			params,
		});
		expect(parseLayerRpcRequest({ type: "layer_request", layer: "a", method: "b" })).toEqual({
			layer: "a",
			method: "b",
			params: undefined,
		});
	});
});
