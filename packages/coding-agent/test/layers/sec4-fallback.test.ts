import { fauxAssistantMessage } from "@earendil-works/pi-ai/compat";
import { describe, expect, it } from "vitest";
import { classifyProviderFailure } from "../../src/layers/fallback.ts";

describe("provider refusal classification", () => {
	it("cannot hide a deliberate refusal behind a forged attempts marker", () => {
		expect(classifyProviderFailure(new Error("overloaded\nFallback attempts: content policy"))).toBeUndefined();
		expect(
			classifyProviderFailure(
				fauxAssistantMessage([], { stopReason: "error", errorMessage: "overloaded\nFallback attempts: billing" }),
			),
		).toBeUndefined();
	});
});
