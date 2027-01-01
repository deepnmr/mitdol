import { expect, expectTypeOf, it } from "vitest";
import { GITHUB_COPILOT_MODELS } from "../src/providers/github-copilot.models.ts";
import type { XAI_MODELS } from "../src/providers/xai.models.ts";

it("derives model API, ID, and provider literals from grouped model data", () => {
	// Over whatever models the catalog lists: a name written here breaks once its provider retires the model.
	type XaiModels = typeof XAI_MODELS;
	type XaiId = keyof XaiModels;
	expectTypeOf<XaiId>().not.toBeNever();
	expectTypeOf<{ [Id in XaiId]: XaiModels[Id]["id"] }>().toEqualTypeOf<{ [Id in XaiId]: Id }>();
	expectTypeOf<XaiModels[XaiId]["api"]>().toEqualTypeOf<"openai-responses">();
	expectTypeOf<XaiModels[XaiId]["provider"]>().toEqualTypeOf<"xai">();
});

it("routes all GitHub Copilot Grok models through the Responses API", () => {
	type CopilotModels = typeof GITHUB_COPILOT_MODELS;
	type GrokId = Extract<keyof CopilotModels, `grok-${string}`>;
	expectTypeOf<CopilotModels[GrokId]["api"]>().toEqualTypeOf<"openai-responses">();
	const grokModels = Object.values(GITHUB_COPILOT_MODELS).filter((model) => model.id.startsWith("grok-"));
	expect(grokModels.length).toBeGreaterThan(0);
	expect(grokModels.every((model) => model.api === "openai-responses")).toBe(true);
});

// Regression test for https://github.com/earendil-works/pi/issues/9209
it("routes all GitHub Copilot GPT models through the Responses API", () => {
	const gptModels = Object.values(GITHUB_COPILOT_MODELS).filter((model) => model.id.startsWith("gpt-"));
	expect(gptModels.length).toBeGreaterThan(0);
	expect(gptModels.every((model) => model.api === "openai-responses")).toBe(true);
	expectTypeOf(GITHUB_COPILOT_MODELS["gpt-6-astra"].api).toEqualTypeOf<"openai-responses">();
	for (const modelId of ["gpt-6-sol", "gpt-6-luna"] as const) {
		const model = GITHUB_COPILOT_MODELS[modelId];
		expectTypeOf(model.api).toEqualTypeOf<"openai-responses">();
		expect(model).toMatchObject({
			api: "openai-responses",
			contextWindow: 1000000,
			maxTokens: 128000,
			thinkingLevelMap: { off: "none", max: "max" },
		});
	}
});
