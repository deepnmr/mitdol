// Endpoint credential declarations are resolved at each request and their sent values are redacted.
import { type Api, type Model, normalizeContext } from "@earendil-works/pi-ai";
import { getApiProvider } from "@earendil-works/pi-ai/compat";
import { describe, expect, it, vi } from "vitest";
import { BRAND } from "../../src/brand.generated.ts";
import { toProviderConfig } from "../../src/layers/scripted-provider.ts";
import { redactSecrets } from "../../src/layers/secrets.ts";

describe("endpoint credential security", () => {
	it.each(["!echo bad", "lower_key", "A-B", "PI_SECRET", `${BRAND.envPrefix}_SECRET`])(
		"refuses invalid or internal apiKeyEnv %s",
		(apiKeyEnv) => {
			expect(() =>
				toProviderConfig({
					kind: "endpoint",
					api: "openai-completions",
					baseUrl: "https://example.invalid",
					apiKeyEnv,
					models: [],
				}),
			).toThrow(/uppercase external/);
		},
	);
	it("reads rotated keys and resolved header secrets at every request", () => {
		vi.stubEnv("SEC3C_TOKEN", undefined);
		const config = toProviderConfig({
			kind: "endpoint",
			api: "openai-completions",
			baseUrl: "https://example.invalid",
			apiKeyEnv: "SEC3C_TOKEN",
			headers: { Authorization: "Bearer $SEC3C_HEADER" },
			models: [],
		});
		const api = getApiProvider("openai-completions");
		expect(api).toBeDefined();
		const spy = vi.spyOn(api!, "streamSimple").mockImplementation(() => {
			throw new Error("request intercepted");
		});
		const model: Model<Api> = {
			id: "one",
			name: "One",
			provider: "sec3c",
			api: "openai-completions",
			baseUrl: "https://example.invalid",
			reasoning: false,
			input: ["text"],
			contextWindow: 100,
			maxTokens: 20,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		};
		try {
			for (const suffix of ["first", "rotated"]) {
				const key = `sec3c-key-${suffix}`;
				const header = `sec3c-header-${suffix}`;
				vi.stubEnv("SEC3C_TOKEN", key);
				vi.stubEnv("SEC3C_HEADER", header);
				expect(() => config.streamSimple!(model, normalizeContext({ messages: [] }))).toThrow(
					"request intercepted",
				);
				expect(spy.mock.lastCall?.[2]).toMatchObject({
					apiKey: key,
					headers: { Authorization: `Bearer ${header}` },
				});
				expect(redactSecrets(key)).not.toContain(key);
				expect(redactSecrets(`Bearer ${header}`)).not.toContain(header);
			}
		} finally {
			spy.mockRestore();
		}
	});
});
