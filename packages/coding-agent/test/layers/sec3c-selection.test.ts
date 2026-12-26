// Fullscreen selection uses the same credential boundary as message copy.
// vitest: isolated (the secret set is module state)
import { expect, it, vi } from "vitest";
import { registerSecret } from "../../src/layers/secrets.ts";
import { createInteractiveTui } from "../../src/modes/interactive/tui-renderer.ts";
import { copyToClipboard } from "../../src/utils/clipboard.ts";

vi.mock("../../src/utils/clipboard.ts", () => ({ copyToClipboard: vi.fn() }));

it("redacts the configured selection clipboard callback", async () => {
	const secret = "selection-canary-0123456789";
	registerSecret(secret);
	const ui = createInteractiveTui({
		tuiMode: "fullscreen",
		showHardwareCursor: false,
		logDirectory: "",
		terminal: {} as never,
	});
	const copy = Reflect.get(ui, "copySelection") as (text: string) => Promise<boolean | string>;
	expect(await copy(`selected ${secret}`)).toBe(true);
	expect(copyToClipboard).toHaveBeenCalledWith("selected [redacted]");
});
