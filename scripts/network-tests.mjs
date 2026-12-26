// Exact identities of tests excluded only when outbound network is blocked.
import { relative } from "node:path";
import { fileURLToPath } from "node:url";

export function networkFilter(tests, required = false) {
	if (!Array.isArray(tests) || required && tests.length === 0) throw new Error("Network test list must not be empty");
	for (const entry of tests) {
		if (typeof entry.file !== "string" || !/^packages\/[a-z0-9-]+\/test\/[A-Za-z0-9_./-]+\.[cm]?[jt]sx?$/.test(entry.file) || entry.file.split("/").includes("..") || typeof entry.fullName !== "string" || !entry.fullName.trim()) throw new Error("Invalid network test identity");
	}
	return tests.length === 0 ? [] : ["-t", `^(?!(?:${tests.map(entry => entry.fullName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})$)`];
}

export function verifyNetworkReport(report, tests, root = fileURLToPath(new URL("../", import.meta.url))) {
	if (!(report.numPassedTests > 0)) throw new Error("Blocked-network run executed no passing tests");
	for (const entry of tests) {
		let found = false;
		for (const file of report.testResults) {
			const path = relative(root, file.name).replaceAll("\\", "/");
			for (const test of file.assertionResults) {
				if (test.fullName !== entry.fullName) continue;
				if (path !== entry.file || !["skipped", "pending"].includes(test.status)) throw new Error("Network exclusion does not match the exact listed test");
				found = true;
			}
		}
		if (!found) throw new Error("Listed network test is missing from the report");
	}
}
