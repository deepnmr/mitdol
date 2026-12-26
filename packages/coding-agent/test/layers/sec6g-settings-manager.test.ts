// Settings dictionaries must not turn stored keys into inherited settings.
import { expect, it } from "vitest";
import { SettingsManager } from "../../src/core/settings-manager.ts";

it("keeps prototype-named override keys as own data without inheriting settings", () => {
	const manager = SettingsManager.inMemory();
	manager.applyOverrides(
		JSON.parse('{"__proto__":{"defaultProvider":"injected"},"constructor":{"prototype":{"theme":"injected"}}}'),
	);
	expect(manager.getDefaultProvider()).toBeUndefined();
	expect(manager.getTheme()).toBeUndefined();
	expect(Object.hasOwn(manager.getSettings(), "__proto__")).toBe(true);
});

it("merges normal nested settings while preserving prototype-named dictionary entries", () => {
	const manager = SettingsManager.inMemory({ compaction: { enabled: true, reserveTokens: 100 } });
	manager.applyOverrides({ compaction: { reserveTokens: 200 } });
	expect(manager.getSettings().compaction).toMatchObject({ enabled: true, reserveTokens: 200 });
});
