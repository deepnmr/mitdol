// Print and RPC share a diagnostic sink that redacts before stderr formatting.
// vitest: isolated (the secret set is module state)
import { expect, it, vi } from "vitest";
import { registerSecret } from "../../src/layers/secrets.ts";
import { writeDiagnosticsToStderr } from "../../src/modes/diagnostics-stderr.ts";

it("redacts runtime diagnostic messages at the common stderr sink", () => {
	const secret = "diagnostic-secret-canary-1234";
	registerSecret(secret);
	const output = vi.spyOn(console, "error").mockImplementation(() => {});
	try {
		writeDiagnosticsToStderr([{ type: "error", message: secret }]);
		expect(output).toHaveBeenCalledOnce();
		expect(String(output.mock.calls[0][0])).toContain("[redacted]");
		expect(String(output.mock.calls[0][0])).not.toContain(secret);
	} finally {
		output.mockRestore();
	}
});
