import { describe, expect, it, vi } from "vitest";
import { handleLayerCommand } from "../../src/layers/cli.ts";
import * as product from "../../src/layers/product.ts";

describe("broken launcher help exception", () => {
	it("only exempts a help or version flag in the first argument", async () => {
		vi.spyOn(product, "productProblem").mockReturnValue("broken launcher");
		vi.spyOn(console, "error").mockImplementation(() => {});
		for (const flag of ["-h", "--help", "-v", "--version"]) {
			expect(await handleLayerCommand([flag])).toBeUndefined();
			expect(await handleLayerCommand(["--append-system-prompt", flag])).toBe(1);
		}
	});
});
