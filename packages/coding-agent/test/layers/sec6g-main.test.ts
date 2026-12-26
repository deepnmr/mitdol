// CLI diagnostics redact credentials before reporting argument errors.
// vitest: isolated (the secret registry belongs to this module graph)
import { expect, it, vi } from "vitest";
import { main } from "../../src/main.ts";

it("redacts environment credentials in argument diagnostics", async () => {
	const secret = "sec6g-diagnostic-credential-0123456789";
	vi.stubEnv("SEC6G_API_KEY", secret);
	const output = vi.spyOn(console, "error").mockImplementation(() => {});
	vi.spyOn(process, "exit").mockImplementation(() => {
		throw new Error("exit");
	});
	await expect(main(["--offline", "--mode", secret])).rejects.toThrow("exit");
	expect(output.mock.calls.flat().join("\n")).toContain("[redacted]");
	expect(output.mock.calls.flat().join("\n")).not.toContain(secret);
});

it("registers the CLI API key before argument diagnostics", async () => {
	const secret = "sec6g-inline-credential-0123456789";
	const output = vi.spyOn(console, "error").mockImplementation(() => {});
	vi.spyOn(process, "exit").mockImplementation(() => {
		throw new Error("exit");
	});
	await expect(main(["--offline", "--api-key", secret, "--mode", secret])).rejects.toThrow("exit");
	expect(output.mock.calls.flat().join("\n")).toContain("[redacted]");
	expect(output.mock.calls.flat().join("\n")).not.toContain(secret);
});
