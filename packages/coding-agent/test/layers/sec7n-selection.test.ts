// An active selection is copied through the same redaction as every other copy.
// vitest: isolated (the secret set is module state)
import { Text } from "@earendil-works/pi-tui";
import { afterEach, expect, it, vi } from "vitest";
import { VirtualTerminal } from "../../../tui/test/virtual-terminal.ts";
import { registerSecret } from "../../src/layers/secrets.ts";
import { initTheme } from "../../src/modes/interactive/theme/theme.ts";
import { createInteractiveTui } from "../../src/modes/interactive/tui-renderer.ts";
import { copyToClipboard } from "../../src/utils/clipboard.ts";

vi.mock("../../src/utils/clipboard.ts", () => ({ copyToClipboard: vi.fn() }));
afterEach(() => vi.clearAllMocks());

it("217-1 redacts the active selection copied by the copy command", async () => {
	const secret = "sec7n-screen-0123456789";
	registerSecret(secret);
	initTheme();
	const terminal = new VirtualTerminal(40, 6);
	const ui = createInteractiveTui({
		tuiMode: "fullscreen",
		showHardwareCursor: false,
		logDirectory: "",
		fullscreenCopyOnSelect: false,
		terminal,
	});
	if (!("copyActiveSelectionToClipboard" in ui)) throw new Error("expected the fullscreen renderer");
	const screen = ui as typeof ui & { copyActiveSelectionToClipboard(): Promise<boolean> };
	ui.addChild(new Text(`key ${secret}`, 0, 0));
	ui.start();
	try {
		await terminal.waitForRender();
		terminal.sendInput("\x1b[<0;1;1M");
		terminal.sendInput("\x1b[<32;40;1M");
		terminal.sendInput("\x1b[<0;40;1m");
		await terminal.waitForRender();
		expect(copyToClipboard).not.toHaveBeenCalled();
		expect(await screen.copyActiveSelectionToClipboard()).toBe(true);
		expect(copyToClipboard).toHaveBeenCalledExactlyOnceWith("key [redacted]");
	} finally {
		ui.stop();
	}
});
