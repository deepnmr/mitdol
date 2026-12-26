// Rendered debug output must not disclose styled or wrapped credentials.
// vitest: isolated (the secret set is module state)
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { ENV_AGENT_DIR, getDebugLogPath } from "../../src/config.ts";
import { registerSecret } from "../../src/layers/secrets.ts";
import { InteractiveMode } from "../../src/modes/interactive/interactive-mode.ts";
import { initTheme } from "../../src/modes/interactive/theme/theme.ts";

it("redacts styled and wrapped rendered credentials before debug log framing", () => {
	const dir = mkdtempSync(join(tmpdir(), "debug-redaction-"));
	const secret = "debug-canary-0123456789abcdefghijk";
	registerSecret(secret);
	vi.stubEnv(ENV_AGENT_DIR, dir);
	try {
		initTheme();
		const lines = [
			"unchanged",
			`${secret.slice(0, 12)}\x1b[31m${secret.slice(12, 20)}`,
			`${secret.slice(20)}\x1b[0m`,
		];
		const debug = Reflect.get(InteractiveMode.prototype, "handleDebugCommand") as (this: object) => void;
		debug.call({
			ui: { terminal: { columns: 20, rows: 24 }, render: () => lines, requestRender() {} },
			session: { messages: [{ role: "user", content: secret }] },
			chatContainer: { addChild() {} },
		});
		const log = readFileSync(getDebugLogPath(), "utf8");
		expect(log).toContain('[0] (w=9) "unchanged"');
		expect(log).toContain("Total lines: 3");
		for (const fragment of [secret, secret.slice(0, 12), secret.slice(12, 20), secret.slice(20)]) {
			expect(log).not.toContain(fragment);
		}
		expect(lines[1]).toContain(secret.slice(0, 12));
	} finally {
		vi.unstubAllEnvs();
		rmSync(dir, { recursive: true, force: true });
	}
});
