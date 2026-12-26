// Session transcripts are private when created and when an older transcript is opened.
import { chmodSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, it } from "vitest";
import { SessionManager } from "../../src/core/session-manager.ts";

it("creates private transcripts and repairs exposed transcripts on open", () => {
	const dir = mkdtempSync(join(tmpdir(), "session-permissions-"));
	try {
		const manager = SessionManager.create(dir, join(dir, "sessions"));
		manager.appendMessage({ role: "user", content: "private conversation", timestamp: Date.now() });
		const file = manager.getSessionFile()!;
		expect(statSync(file).mode & 0o777).toBe(0o600);
		expect(statSync(dirname(file)).mode & 0o777).toBe(0o700);
		chmodSync(file, 0o644);
		chmodSync(dirname(file), 0o755);
		SessionManager.open(file);
		expect(statSync(file).mode & 0o777).toBe(0o600);
		// 074-1: a folder the user chose keeps its mode; the private file protects the transcript.
		expect(statSync(dirname(file)).mode & 0o777).toBe(0o755);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
