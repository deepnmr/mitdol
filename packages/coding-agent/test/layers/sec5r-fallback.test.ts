// Fallback configuration and request state do not override a new user selection.
import { fauxAssistantMessage, registerFauxProvider } from "@earendil-works/pi-ai/compat";
import { describe, expect, it } from "vitest";
import type { ExtensionContext } from "../../src/core/extensions/types.ts";
import { SessionManager } from "../../src/core/session-manager.ts";
import { createFallbackFeature, getModelFallback, parseFallbackModels } from "../../src/layers/fallback.ts";
import type { HostServices } from "../../src/layers/host-services.ts";

describe("round 5 fallback boundaries", () => {
	it("drops a pending fallback when the selected model changes", () => {
		const provider = registerFauxProvider({ models: [{ id: "primary" }, { id: "backup" }, { id: "chosen" }] });
		const manager = SessionManager.inMemory();
		const primary = provider.getModel("primary")!;
		const backup = provider.getModel("backup")!;
		const chosen = provider.getModel("chosen")!;
		const host = {
			settings: { section: () => [{ provider: backup.provider, id: backup.id }] },
			pi: { appendEntry: () => {} },
			onSessionStart: (listener: (context: ExtensionContext) => void) =>
				listener({ sessionManager: manager, modelRegistry: { find: () => backup } } as unknown as ExtensionContext),
			onSessionShutdown: () => {},
			emitOutput: () => {},
		} as unknown as HostServices;
		const feature = createFallbackFeature(host);
		try {
			const recovery = getModelFallback(manager)!;
			expect(recovery.model(primary)).toBe(primary);
			expect(
				recovery.recover({
					...fauxAssistantMessage([], { stopReason: "error", errorMessage: "429 limited" }),
					provider: primary.provider,
					model: primary.id,
				}),
			).toBe(true);
			expect(recovery.model(primary)).toBe(backup);
			expect(recovery.model(chosen)).toBe(chosen);
		} finally {
			feature.dispose();
			provider.unregister();
		}
	});
	it("rejects control characters and unbounded fallback lists and names", () => {
		for (const entry of [
			{ provider: "p\u001b", id: "m" },
			{ provider: "p", id: "m\nforged" },
			{ provider: "p".repeat(257), id: "m" },
		])
			expect(parseFallbackModels([entry]).models).toEqual([]);
		expect(parseFallbackModels(Array.from({ length: 65 }, () => ({ provider: "p", id: "m" }))).models).toEqual([]);
		expect(parseFallbackModels([{ provider: "p", id: "m".repeat(257) }]).problems.join(" ")).toContain("256");
		expect(
			parseFallbackModels(Array.from({ length: 65 }, () => ({ provider: "p", id: "m" }))).problems.join(" "),
		).toContain("64");
	});
});
