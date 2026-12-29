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

	it("leaves /bug to a layer that offers the command", async () => {
		const handleBugCommand = vi.fn();
		const received: string[] = [];
		const mode: { defaultEditor: { onSubmit?: (text: string) => Promise<void> } } & Record<string, unknown> = {
			defaultEditor: {},
			editor: { addToHistory: vi.fn(), setText: vi.fn() },
			session: { isCompacting: false, isStreaming: false, isBashRunning: false },
			flushPendingBashComponents: vi.fn(),
			handleBugCommand,
			onInputCallback: (text: string) => received.push(text),
		};
		const { setupEditorSubmitHandler } = InteractiveMode.prototype as unknown as {
			setupEditorSubmitHandler(this: typeof mode): void;
		};
		setupEditorSubmitHandler.call(mode);
		await mode.defaultEditor.onSubmit?.("/bug the panel is empty");
		await mode.defaultEditor.onSubmit?.("/bug");
		expect(handleBugCommand).not.toHaveBeenCalled();
		expect(received).toEqual(["/bug the panel is empty", "/bug"]);
	});
});
