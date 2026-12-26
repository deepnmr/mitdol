import { describe, expect, it, vi } from "vitest";
import { BRAND } from "../../src/brand.generated.ts";
import { InteractiveMode } from "../../src/modes/interactive/interactive-mode.ts";

describe("disabled upstream bug command", () => {
	it("refuses execution before reading session information", async () => {
		expect(BRAND.services.upstreamGateway).toBe(false);
		const mode = Object.create(InteractiveMode.prototype) as {
			handleBugCommand(hint: undefined): Promise<void>;
			showError: (message: string) => void;
		};
		mode.showError = vi.fn();
		await mode.handleBugCommand(undefined);
		expect(mode.showError).toHaveBeenCalledWith("Bug reports are disabled in this build.");
	});
});
