// A child receives the credentials of its own model's provider only.
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { createChildrenFeature } from "../../src/layers/children.ts";
import { createFakeHost, testLayer } from "./support/fake-host.ts";

it("087-1 resolves only the key of the child model's provider", async () => {
	const fixture = await createFakeHost();
	fixture.host.agentDir = join(fixture.dir, "agent-settings");
	const registry = fixture.host.extensionContext()!.modelRegistry;
	const own = fixture.faux.getModel().provider;
	expect(new Set(registry.getAll().map((model) => model.provider)).size).toBeGreaterThan(1);
	const resolveKey = vi.spyOn(registry, "getApiKeyForProvider");
	const children = createChildrenFeature(fixture.host);
	try {
		const result = await children.forLayer(testLayer).spawn({ prompt: "run" }).result();
		expect(result).toMatchObject({ state: "completed", text: "answer" });
		expect(resolveKey.mock.calls).toEqual([[own]]);
	} finally {
		await children.dispose();
		await fixture.dispose();
	}
});
