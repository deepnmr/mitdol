// Layer command option values cannot double as trust or overwrite flags.
import { expect, it, vi } from "vitest";
import { handleLayerCommand } from "../../src/layers/cli.ts";

it("refuses a flag-looking layer path instead of promoting it to trust", async () => {
	const output = vi.spyOn(console, "log").mockImplementation(() => {});
	const error = vi.spyOn(console, "error").mockImplementation(() => {});
	try {
		expect(await handleLayerCommand(["layers", "--layer", "--trust-layer", "--json"])).toBe(1);
		expect(error).toHaveBeenCalled();
	} finally {
		output.mockRestore();
		error.mockRestore();
	}
});
