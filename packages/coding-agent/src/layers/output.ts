// The layer output stream and the layer RPC entry: how layer events reach JSON/RPC output and how an RPC
// client reaches a layer. The print and RPC modes each connect here with one call; hosts publish and register.

import type { LayerOutputRecord } from "./host-services.ts";

/** A request an RPC client sends to a layer: `{ "type": "layer_request", "layer", "method", "params" }`. */
export interface LayerRpcRequest {
	layer: string;
	method: string;
	params: unknown;
}

/** Answer to a layer request. */
export type LayerRpcResult = { kind: "ok"; data: unknown } | { kind: "error"; message: string };

type OutputListener = (record: LayerOutputRecord) => void;
type RpcDispatcher = (request: LayerRpcRequest) => Promise<LayerRpcResult | undefined>;

const outputListeners = new Set<OutputListener>();
const rpcDispatchers = new Set<RpcDispatcher>();

/** Called by an output mode: receives every layer output record until the returned function is called. */
export function subscribeLayerOutput(listener: OutputListener): () => void {
	outputListeners.add(listener);
	return () => {
		outputListeners.delete(listener);
	};
}

/** Called by a layer host: sends one record to every connected output mode. */
export function publishLayerOutput(record: LayerOutputRecord): void {
	for (const listener of outputListeners) {
		try {
			listener(record);
		} catch {
			// Transport exceptions must not change the result of the layer callback publishing this record.
			console.warn("Layer output listener failed");
		}
	}
}

/** Called by a layer host: offers its layers' RPC methods until the returned function is called. */
export function registerLayerRpcDispatcher(dispatcher: RpcDispatcher): () => void {
	rpcDispatchers.add(dispatcher);
	return () => {
		rpcDispatchers.delete(dispatcher);
	};
}

/** Called by the RPC mode for a `layer_request`: the first host that knows the layer and method answers. */
export async function dispatchLayerRpc(request: LayerRpcRequest): Promise<LayerRpcResult> {
	for (const dispatcher of rpcDispatchers) {
		const result = await dispatcher(request);
		if (result !== undefined) return result;
	}
	return { kind: "error", message: `no layer ${request.layer} with RPC method ${request.method}` };
}

/** Reads a `layer_request` command from the wire. Undefined when it is not one or is malformed. */
export function parseLayerRpcRequest(command: unknown): LayerRpcRequest | undefined {
	if (typeof command !== "object" || command === null) return undefined;
	const data = command as Record<string, unknown>;
	if (data.type !== "layer_request" || typeof data.layer !== "string" || typeof data.method !== "string") {
		return undefined;
	}
	return { layer: data.layer, method: data.method, params: data.params };
}
