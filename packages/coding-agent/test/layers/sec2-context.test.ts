import { describe, expect, it } from "vitest";
import { layerEntryType } from "../../src/layers/context.ts";

describe("context namespace security", () => {
	it.each(["aa:bb", "../aa"])("refuses unsafe layer namespace %s", (layer) => {
		expect(() => layerEntryType(layer, "event")).toThrow();
	});
});
