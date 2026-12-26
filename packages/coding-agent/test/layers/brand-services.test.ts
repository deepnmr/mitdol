import { describe, expect, it, vi } from "vitest";
import { uploadBugReport } from "../../src/core/bug-report-upload.ts";
import { getLatestPiRelease } from "../../src/utils/version-check.ts";

describe("disabled brand services", () => {
	it("does not request an upstream version", async () => {
		const fetch = vi.spyOn(globalThis, "fetch");
		expect(await getLatestPiRelease("1.0.0")).toBeUndefined();
		expect(fetch).not.toHaveBeenCalled();
	});
	it("rejects bug uploads before reading the bundle or making a request", async () => {
		const fetch = vi.spyOn(globalThis, "fetch");
		await expect(uploadBugReport({} as Parameters<typeof uploadBugReport>[0])).rejects.toThrow(
			"not available in this build",
		);
		expect(fetch).not.toHaveBeenCalled();
	});
});
