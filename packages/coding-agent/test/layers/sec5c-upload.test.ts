// Report values are redacted before the serializer and again at the file boundary.
// vitest: isolated (the secret set is module state)
import { afterEach, expect, it, vi } from "vitest";
import type { BugReportBundle } from "../../src/core/bug-report.ts";
import { uploadBugReport } from "../../src/core/bug-report-upload.ts";
import { registerSecret } from "../../src/layers/secrets.ts";

vi.mock("../../src/brand.generated.ts", () => ({ BRAND: { services: { upstreamGateway: true } } }));
const observed = vi.hoisted(() => ({ summary: "" }));
vi.mock("../../src/core/bug-report.ts", () => ({
	bugReportFiles: (bundle: BugReportBundle) => {
		observed.summary = bundle.summary!;
		return [{ name: "report.json", contentType: "application/json", data: JSON.stringify(bundle) }];
	},
}));
afterEach(() => vi.unstubAllGlobals());

it("redacts report input before JSON serialization without changing the original bundle", async () => {
	const secret = ["quoted", '"\\\n', "example"].join("-");
	registerSecret(secret);
	vi.stubGlobal("fetch", async () => Response.json({ ok: true, bug_report: { id: "report" } }));
	const bundle = { summary: secret } as BugReportBundle;
	await uploadBugReport(bundle, { gatewayUrl: "http://localhost" });
	expect(observed.summary).toBe("[redacted]");
	expect(bundle.summary).toBe(secret);
});
