// Duplicate-source ordering and registry release preserve unrelated registrations.
import { describe, expect, it } from "vitest";
import { NameRegistry } from "../../src/layers/registry.ts";
import { type LayerCandidate, resolveLayers } from "../../src/layers/resolve.ts";

describe("duplicate layer source ordering", () => {
	it("retains one candidate when the same source appears twice", () => {
		const candidate: LayerCandidate = {
			source: "/layers/duplicate",
			manifest: {
				name: "duplicate",
				version: "1.0.0",
				level: 1,
				engine: "^1.0.0",
				requires: {},
				main: "index.ts",
				product: undefined,
			},
		};
		const plan = resolveLayers([candidate, candidate], "1.0.0");
		expect(plan.order).toEqual([candidate]);
		expect(plan.rejected).toMatchObject([{ code: "LAYER_NAME_CONFLICT", candidate }]);
	});
	it("breaks source ties in either input direction", () => {
		const candidate: LayerCandidate = {
			source: "/z",
			manifest: {
				name: "duplicate",
				version: "1.0.0",
				level: 1,
				engine: "^1.0.0",
				requires: {},
				main: "index.ts",
				product: undefined,
			},
		};
		const earlier = { ...candidate, source: "/a" };
		expect(resolveLayers([candidate, earlier], "1.0.0").order).toEqual([earlier]);
	});
});

describe("registry release ownership", () => {
	it("leaves engine and other-layer names registered", () => {
		const registry = new NameRegistry();
		registry.reserve("tool", ["read"]);
		registry.claim("command", "kept", { layer: "other", level: 1 }, false);
		registry.claim("tool", "removed", { layer: "gone", level: 1 }, false);
		registry.release("gone");
		expect(registry.owner("tool", "removed")).toBeUndefined();
		expect(registry.list("command")).toEqual([{ name: "kept", owner: { layer: "other", level: 1 } }]);
		expect(registry.owner("tool", "read")).toEqual({ layer: "engine", level: 0 });
	});
});
