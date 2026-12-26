import { describe, expect, it } from "vitest";
import { BRAND } from "../../src/brand.generated.ts";
import { toProviderConfig } from "../../src/layers/scripted-provider.ts";

describe("endpoint header references", () => {
	it.each(["!echo token", "$PI_SECRET", `Bearer \${${BRAND.envPrefix}_SECRET}`])(
		"refuses command and internal header reference %s",
		(value) => {
			expect(() =>
				toProviderConfig({
					kind: "endpoint",
					api: "openai-completions",
					baseUrl: "https://example.invalid",
					headers: { Authorization: value },
					models: [],
				}),
			).toThrow();
		},
	);
});
