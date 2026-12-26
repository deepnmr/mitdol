// A disabled bug-report destination never attempts an outgoing request.
import { describe, expect, it, vi } from "vitest";
import { BRAND } from "../../src/brand.generated.ts";
import { uploadBugReport } from "../../src/core/bug-report-upload.ts";

describe("disabled bug-report destination", () => {
	it("rejects before reading the bundle or making a request", async () => {
		expect(BRAND.services.upstreamGateway).toBe(false);
		const request = vi.fn();
		vi.stubGlobal("fetch", request);
		try {
			await expect(uploadBugReport(Object.create(null))).rejects.toThrow("Bug report upload is not available");
			expect(request).not.toHaveBeenCalled();
		} finally {
			vi.unstubAllGlobals();
		}
	});
});
