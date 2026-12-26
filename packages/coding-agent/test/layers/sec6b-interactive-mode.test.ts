// Message values must be redacted before debug JSON framing.
// vitest: isolated (the secret registry is process state)
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { ENV_AGENT_DIR, getDebugLogPath } from "../../src/config.ts";
import { registerSecret } from "../../src/layers/secrets.ts";
import { InteractiveMode } from "../../src/modes/interactive/interactive-mode.ts";
import { initTheme } from "../../src/modes/interactive/theme/theme.ts";

it("redacts message values before debug JSON serialization", () => {
	const dir = mkdtempSync(join(tmpdir(), "sec6b-debug-"));
	vi.stubEnv(ENV_AGENT_DIR, dir);
	try {
		initTheme();
		const secret = "debug_assignment_value_739184";
		registerSecret(secret);
		const stringify = JSON.stringify;
		const serializedMessages: unknown[] = [];
		vi.spyOn(JSON, "stringify").mockImplementation((value: unknown) => {
			if (typeof value === "object" && value !== null && Reflect.get(value, "role") === "user")
				serializedMessages.push(value);
			return stringify(value);
		});
		const debug = Reflect.get(InteractiveMode.prototype, "handleDebugCommand") as (this: object) => void;
		debug.call({
			ui: { terminal: { columns: 80, rows: 24 }, render: () => [], requestRender() {} },
			session: {
				messages: [{ role: "user", content: "configuration\nAPI_KEY=debug_assignment_value_739184\nend" }],
			},
			chatContainer: { addChild() {} },
		});
		expect(readFileSync(getDebugLogPath(), "utf8")).not.toContain("debug_assignment_value_739184");
		expect(serializedMessages).toEqual([{ role: "user", content: "configuration\nAPI_KEY=[redacted]\nend" }]);
	} finally {
		vi.restoreAllMocks();
		vi.unstubAllEnvs();
		rmSync(dir, { recursive: true, force: true });
	}
});
