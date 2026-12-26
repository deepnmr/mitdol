// Header environment names are normalized for the Windows case-insensitive environment boundary.
import { describe, expect, it } from "vitest";
import { BRAND } from "../../src/brand.generated.ts";
import { toProviderConfig } from "../../src/layers/scripted-provider.ts";

describe("round 5 endpoint provider headers", () => {
	it.each(["pi_offline", `${BRAND.envPrefix.toLowerCase()}_coding_agent_dir`])(
		"refuses internal header environment %s",
		(name) => {
			expect(() =>
				toProviderConfig({
					kind: "endpoint",
					baseUrl: "https://example.invalid",
					api: "openai-completions",
					headers: { "X-Value": `$${name}` },
					models: [{ id: "model" }],
				}),
			).toThrow(/internal environment variables/);
		},
	);
});
