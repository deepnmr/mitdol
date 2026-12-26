// Upload boundaries redact report text and honor the build gateway switch.
// vitest: isolated (the secret set is module state)
import { afterEach, expect, it, vi } from "vitest";
import type { BugReportBundle } from "../../src/core/bug-report.ts";
import { uploadBugReport } from "../../src/core/bug-report-upload.ts";
import { registerSecret } from "../../src/layers/secrets.ts";

const build = vi.hoisted(() => ({ services: { upstreamGateway: true } }));
vi.mock("../../src/brand.generated.ts", () => ({ BRAND: build }));
vi.mock("../../src/core/bug-report.ts", () => ({
	bugReportFiles: (bundle: BugReportBundle) => [
		{ name: "summary.md", data: bundle.summary, contentType: "text/plain" },
	],
}));
afterEach(() => {
	vi.unstubAllGlobals();
	build.services.upstreamGateway = true;
});

it("redacts every multipart file before fetch", async () => {
	const secret = "upload-secret-canary-12345";
	registerSecret(secret);
	const fetch = vi.fn(async (_url: URL, options: RequestInit) => {
		const file = (options.body as FormData).get("summary.md") as File;
		expect(await file.text()).toBe("[redacted]");
		return Response.json({ ok: true, bug_report: { id: "report-id" } });
	});
	vi.stubGlobal("fetch", fetch);
	await expect(
		uploadBugReport({ summary: secret } as BugReportBundle, { gatewayUrl: "http://localhost" }),
	).resolves.toEqual({ id: "report-id" });
});

it("returns before fetch when the upstream gateway is disabled", async () => {
	build.services.upstreamGateway = false;
	const fetch = vi.fn();
	vi.stubGlobal("fetch", fetch);
	await expect(uploadBugReport({} as BugReportBundle)).rejects.toThrow("not available");
	expect(fetch).not.toHaveBeenCalled();
});
