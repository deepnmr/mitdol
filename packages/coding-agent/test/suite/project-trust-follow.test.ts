import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SettingsManager } from "../../src/core/settings-manager.ts";
import { ProjectTrustStore } from "../../src/core/trust-manager.ts";
import { createHarness } from "./harness.ts";

async function until(check: () => boolean): Promise<void> {
	for (let i = 0; i < 400 && !check(); i++) {
		await new Promise((resolve) => setTimeout(resolve, 10));
	}
}

describe("a project-trust decision of another session reaches an open one", () => {
	it("applies the stored decision at the next idle moment and reloads", async () => {
		const tempDir = mkdtempSync(join(tmpdir(), "trust-follow-"));
		const agentDir = join(tempDir, "agent");
		mkdirSync(agentDir, { recursive: true });
		const harness = await createHarness({
			settingsManager: (sessionDir) => SettingsManager.create(sessionDir, agentDir, { projectTrusted: false }),
			followProjectTrust: true,
		});
		try {
			expect(harness.settingsManager.isProjectTrusted()).toBe(false);

			new ProjectTrustStore(agentDir).set(harness.tempDir, true);
			await until(() => harness.settingsManager.isProjectTrusted());
			expect(harness.settingsManager.isProjectTrusted()).toBe(true);
		} finally {
			harness.session.dispose();
			harness.cleanup();
			rmSync(tempDir, { recursive: true, force: true });
		}
	});

	it("a plain reload adopts the stored decision too", async () => {
		const tempDir = mkdtempSync(join(tmpdir(), "trust-follow-"));
		const agentDir = join(tempDir, "agent");
		mkdirSync(agentDir, { recursive: true });
		const harness = await createHarness({
			settingsManager: (sessionDir) => SettingsManager.create(sessionDir, agentDir, { projectTrusted: true }),
			followProjectTrust: true,
		});
		try {
			new ProjectTrustStore(agentDir).set(harness.tempDir, false);
			await until(() => !harness.settingsManager.isProjectTrusted());
			expect(harness.settingsManager.isProjectTrusted()).toBe(false);
		} finally {
			harness.session.dispose();
			harness.cleanup();
			rmSync(tempDir, { recursive: true, force: true });
		}
	});

	it("without the flag nothing moves", async () => {
		const tempDir = mkdtempSync(join(tmpdir(), "trust-follow-"));
		const agentDir = join(tempDir, "agent");
		mkdirSync(agentDir, { recursive: true });
		const harness = await createHarness({
			settingsManager: (sessionDir) => SettingsManager.create(sessionDir, agentDir, { projectTrusted: false }),
		});
		try {
			new ProjectTrustStore(agentDir).set(harness.tempDir, true);
			await new Promise((resolve) => setTimeout(resolve, 600));
			expect(harness.settingsManager.isProjectTrusted()).toBe(false);
		} finally {
			harness.session.dispose();
			harness.cleanup();
			rmSync(tempDir, { recursive: true, force: true });
		}
	});
});
