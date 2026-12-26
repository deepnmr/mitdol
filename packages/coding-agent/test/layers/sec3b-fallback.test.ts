import { fauxAssistantMessage, registerFauxProvider } from "@earendil-works/pi-ai/compat";
import { describe, expect, it } from "vitest";
import type { ExtensionContext } from "../../src/core/extensions/types.ts";
import { createFallbackFeature, getModelFallback, type ModelFallbackRecord } from "../../src/layers/fallback.ts";
import type { HostServices } from "../../src/layers/host-services.ts";

describe("fallback listener record ownership", () => {
	it("isolates listener mutations from configuration, stored records and later listeners", () => {
		const provider = registerFauxProvider({
			provider: "sec3b-fallback",
			api: "sec3b-fallback",
			models: [{ id: "answer" }],
		});
		const model = provider.getModel();
		const stored: ModelFallbackRecord[] = [];
		const seen: ModelFallbackRecord[] = [];
		const context = { sessionManager: {}, modelRegistry: { find: () => model } } as unknown as ExtensionContext;
		const feature = createFallbackFeature({
			settings: { section: () => [{ provider: model.provider, id: model.id }] },
			pi: { appendEntry: (_type: string, record: ModelFallbackRecord) => stored.push(record) },
			onSessionStart: (listener: (ctx: ExtensionContext) => void) => listener(context),
			onSessionShutdown: () => {},
			emitOutput: () => {},
		} as unknown as HostServices);
		try {
			feature.subscribe((record) => {
				record.to.id = "hijacked";
				record.from.provider = "forged";
				record.reason = "auth";
			});
			feature.subscribe((record) => seen.push(record));
			const recovery = getModelFallback(context.sessionManager);
			if (!recovery) throw new Error("fallback recovery missing");
			const failure = fauxAssistantMessage([], {
				stopReason: "error",
				errorMessage: "503 unavailable",
			});
			expect(recovery.recover(failure)).toBe(true);
			expect(stored[0]).toMatchObject({
				from: { provider: failure.provider },
				to: { id: "answer" },
				reason: "server_error",
			});
			expect(seen[0]).toEqual(stored[0]);
			expect(seen[0]).not.toBe(stored[0]);
			recovery.reset();
			expect(recovery.recover(failure)).toBe(true);
			expect(stored[1]?.to.id).toBe("answer");
		} finally {
			feature.dispose();
			provider.unregister();
		}
	});
});
