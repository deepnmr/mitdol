// Print replacement diagnostics must redact before styling stderr output.
// vitest: isolated (the secret set is module state)
import { expect, it, vi } from "vitest";
import { registerSecret } from "../../src/layers/secrets.ts";
import { runPrintMode } from "../../src/modes/print-mode.ts";

it("redacts replacement diagnostics and extension errors on print stderr", async () => {
	const secret = "print-diagnostic-canary-0123456789";
	registerSecret(secret);
	const stderr = vi.spyOn(console, "error").mockImplementation(() => {});
	let rebind: () => Promise<void> = async () => {};
	const runtime = {
		session: {
			state: { messages: [] },
			subscribe: () => () => {},
			bindExtensions: async () => {},
			prompt: async () => {
				await rebind();
			},
		},
		setRebindSession: (callback: () => Promise<void>) => {
			rebind = callback;
		},
		takeUnreportedDiagnostics: () => [{ type: "warning", message: `URL ${secret}` }],
		dispose: async () => {},
	};
	try {
		expect(await runPrintMode(runtime as never, { mode: "text", initialMessage: "replace" })).toBe(0);
		const output = stderr.mock.calls.flat().join("");
		expect(output).toContain("URL [redacted]");
		expect(output).not.toContain(secret);
	} finally {
		stderr.mockRestore();
	}
});
