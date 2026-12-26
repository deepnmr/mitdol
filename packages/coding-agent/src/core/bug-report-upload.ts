import { BRAND } from "../brand.generated.ts";
import { redactSecrets, redactValue } from "../layers/secrets.ts";
import type { BugReportBundle } from "./bug-report.ts";
import { bugReportFiles } from "./bug-report.ts";
import { getRadiusGatewayUrl } from "./radius.ts";

interface UploadBugReportOptions {
	token?: string;
	signal?: AbortSignal;
	gatewayUrl?: string;
}

/** Upload a report as multipart form data, anonymously or attributed to a Radius account. */
export async function uploadBugReport(
	bundle: BugReportBundle,
	options: UploadBugReportOptions = {},
): Promise<{ id: string }> {
	// Reports go to the upstream project's account gateway; a build that does not use that gateway sends nothing.
	if (!BRAND.services.upstreamGateway) throw new Error("Bug report upload is not available in this build");
	const body = new FormData();
	for (const file of bugReportFiles(redactValue(bundle, []))) {
		body.append(file.name, new Blob([redactSecrets(file.data)], { type: file.contentType }), file.name);
	}
	const response = await fetch(new URL("/v1/bug-reports", options.gatewayUrl ?? getRadiusGatewayUrl()), {
		method: "POST",
		headers: options.token ? { Authorization: `Bearer ${options.token}` } : undefined,
		body,
		signal: options.signal,
	});
	const json = (await response.json().catch(() => null)) as {
		ok?: boolean;
		bug_report?: { id?: string };
		error?: string;
		description?: string;
	} | null;
	if (response.ok && json?.ok === true && typeof json.bug_report?.id === "string") {
		return { id: json.bug_report.id };
	}
	const detail = json && !json.ok ? json.description || json.error : undefined;
	throw new Error(`Bug report upload failed: ${detail || response.statusText || response.status}`);
}
