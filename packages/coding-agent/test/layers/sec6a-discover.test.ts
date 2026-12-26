// Engine option values must not become layer flags during early discovery.
import { expect, it } from "vitest";
import { readLayerFlags } from "../../src/layers/discover.ts";

it("consumes flag-looking --mode values before reading layer options", () => {
	expect(readLayerFlags(["--mode", "--trust-layer"], "layer", "trust-layer")).toEqual({ paths: [], trust: false });
	expect(readLayerFlags(["--mode", "--layer=/untrusted"], "layer", "trust-layer")).toEqual({
		paths: [],
		trust: false,
	});
});
