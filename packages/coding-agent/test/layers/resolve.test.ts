import { describe, expect, it } from "vitest";
import type { LayerManifest } from "../../src/layers/manifest.ts";
import { type LayerCandidate, resolveLayers } from "../../src/layers/resolve.ts";

function layer(name: string, level: number, requires: Record<string, string> = {}, extra: Partial<LayerManifest> = {}) {
	const manifest: LayerManifest = {
		name,
		version: "1.0.0",
		level,
		engine: "^1.0.0",
		requires,
		main: "index.ts",
		product: undefined,
		...extra,
	};
	const candidate: LayerCandidate = { manifest, source: `/layers/${name}` };
	return candidate;
}

function names(candidates: readonly LayerCandidate[]): string[] {
	return candidates.map((candidate) => candidate.manifest.name);
}

function codes(plan: ReturnType<typeof resolveLayers>): Record<string, string> {
	return Object.fromEntries(plan.rejected.map((rejection) => [rejection.candidate.manifest.name, rejection.code]));
}

/** Deterministic shuffle (mulberry32), so a failing order can be replayed from its seed. */
function shuffled<T>(items: readonly T[], seed: number): T[] {
	let state = seed;
	const random = () => {
		state = (state + 0x6d2b79f5) | 0;
		let t = Math.imul(state ^ (state >>> 15), 1 | state);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
	const result = [...items];
	for (let i = result.length - 1; i > 0; i--) {
		const j = Math.floor(random() * (i + 1));
		[result[i], result[j]] = [result[j]!, result[i]!];
	}
	return result;
}

describe("resolveLayers", () => {
	it("mounts lower levels first, then by name", () => {
		const plan = resolveLayers([layer("top", 2, { work: "^1.0.0" }), layer("work", 1), layer("alpha", 1)], "1.0.0");
		expect(names(plan.order)).toEqual(["alpha", "work", "top"]);
		expect(plan.rejected).toEqual([]);
	});

	it("gives one order for 200 shuffles of six layers", () => {
		const layers = [
			layer("work-b", 1),
			layer("work-a", 1),
			layer("work-c", 1),
			layer("top-b", 2, { "work-a": "^1.0.0" }),
			layer("top-a", 2, { "work-b": "^1.0.0", "work-c": "^1.0.0" }),
			layer("top-c", 2),
		];
		const orders = new Set<string>();
		for (let seed = 1; seed <= 200; seed++)
			orders.add(names(resolveLayers(shuffled(layers, seed), "1.0.0").order).join(","));
		expect([...orders]).toEqual(["work-a,work-b,work-c,top-a,top-b,top-c"]);
	});

	it("refuses a layer written for another layer API and keeps the rest", () => {
		const plan = resolveLayers([layer("old", 1, {}, { engine: "^99.0.0" }), layer("work", 1)], "1.0.0");
		expect(names(plan.order)).toEqual(["work"]);
		expect(codes(plan)).toEqual({ old: "LAYER_ENGINE_API_MISMATCH" });
	});

	it("refuses a layer whose lower layer is not installed", () => {
		const plan = resolveLayers([layer("top", 2, { work: "^1.0.0" }), layer("other", 1)], "1.0.0");
		expect(names(plan.order)).toEqual(["other"]);
		expect(codes(plan)).toEqual({ top: "LAYER_DEPENDENCY_MISSING" });
	});

	it.each([
		["*", true],
		[">=0.1.0", true],
		[">=2026.12.28-2", false],
		["^0.1.0", false],
	])("compares a dated version with the range %s: %s", (range, mounts) => {
		const work = layer("work", 1, {}, { version: "2026.12.28-1" });
		const plan = resolveLayers([layer("top", 2, { work: range }), work], "1.0.0");
		expect(names(plan.order)).toEqual(mounts ? ["work", "top"] : ["work"]);
	});

	it("refuses a layer whose lower layer has the wrong version", () => {
		const plan = resolveLayers([layer("top", 2, { work: "^2.0.0" }), layer("work", 1)], "1.0.0");
		expect(names(plan.order)).toEqual(["work"]);
		expect(codes(plan)).toEqual({ top: "LAYER_DEPENDENCY_VERSION_MISMATCH" });
	});

	it("refuses every member of a cycle and what needs them, and keeps unrelated layers", () => {
		const plan = resolveLayers(
			[
				layer("ring-a", 1, { "ring-b": "^1.0.0" }),
				layer("ring-b", 1, { "ring-a": "^1.0.0" }),
				layer("top", 2, { "ring-a": "^1.0.0" }),
				layer("work", 1),
			],
			"1.0.0",
		);
		expect(names(plan.order)).toEqual(["work"]);
		expect(codes(plan)).toEqual({
			"ring-a": "LAYER_DEPENDENCY_CYCLE",
			"ring-b": "LAYER_DEPENDENCY_CYCLE",
			top: "LAYER_DEPENDENCY_UNAVAILABLE",
		});
	});

	it("refuses a layer that requires its own level or a higher one", () => {
		const plan = resolveLayers(
			[layer("work", 1, { peer: "^1.0.0" }), layer("peer", 1), layer("low", 1, { top: "^1.0.0" }), layer("top", 2)],
			"1.0.0",
		);
		expect(names(plan.order)).toEqual(["peer", "top"]);
		expect(codes(plan)).toEqual({ work: "LAYER_LEVEL_VIOLATION", low: "LAYER_LEVEL_VIOLATION" });
	});

	it("keeps the first of two layers with one name, by source folder", () => {
		const second = layer("work", 1);
		second.source = "/z-later/work";
		const plan = resolveLayers([second, layer("work", 1)], "1.0.0");
		expect(plan.order.map((candidate) => candidate.source)).toEqual(["/layers/work"]);
		expect(plan.rejected.map((rejection) => [rejection.candidate.source, rejection.code])).toEqual([
			["/z-later/work", "LAYER_NAME_CONFLICT"],
		]);
	});

	it("refuses a level 2 layer when the level 1 layer it needs was refused for the layer API", () => {
		const plan = resolveLayers(
			[layer("work", 1, {}, { engine: "^2.0.0" }), layer("top", 2, { work: "^1.0.0" })],
			"1.0.0",
		);
		expect(plan.order).toEqual([]);
		expect(codes(plan)).toEqual({ work: "LAYER_ENGINE_API_MISMATCH", top: "LAYER_DEPENDENCY_UNAVAILABLE" });
	});
});
