// Engine-incompatible duplicates cannot displace a compatible trusted candidate.
import { expect, it } from "vitest";
import { type LayerCandidate, resolveLayers } from "../../src/layers/resolve.ts";

it("checks engine compatibility before awarding a duplicate layer name", () => {
	const valid: LayerCandidate = {
		source: "/launcher",
		sourcePriority: 2,
		manifest: {
			name: "lower",
			level: 1,
			version: "1.0.0",
			engine: "*",
			main: "index.ts",
			requires: {},
			product: undefined,
		},
	};
	const incompatible = { source: "/settings", sourcePriority: 1, manifest: { ...valid.manifest, engine: "^2" } };
	const upper = {
		source: "/upper",
		manifest: { ...valid.manifest, name: "upper", level: 2, requires: { lower: "*" } },
	};
	for (const input of [
		[incompatible, valid, upper],
		[upper, valid, incompatible],
	]) {
		const plan = resolveLayers(input, "1.0.0");
		expect(plan.order).toEqual([valid, upper]);
		expect(plan.rejected).toMatchObject([{ candidate: incompatible, code: "LAYER_ENGINE_API_MISMATCH" }]);
	}
});
