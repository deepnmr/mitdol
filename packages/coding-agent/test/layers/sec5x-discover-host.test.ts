// A missing entry refuses only its own layer while a real session remains usable.
// vitest: isolated (the host owns live registries and process listeners)
import { describe, expect, it } from "vitest";
import { hostSession } from "./support/host-session.ts";

describe("missing entry host isolation", () => {
	it("refuses one missing layer and mounts another while answering normally", async () => {
		const host = await hostSession([
			{ name: "missing", manifest: { main: "absent.mjs" }, code: "export default () => {};" },
			{ name: "healthy", code: 'export default api => { api.emit("mounted", true); };' },
		]);
		try {
			await host.prompt();
			expect(host.session.getLastAssistantText()).toBe("host answered");
			expect(host.records).toContainEqual(
				expect.objectContaining({
					type: "layer_diagnostic",
					layer: `refused:${host.paths[0]}`,
					code: "LAYER_MANIFEST_INVALID",
				}),
			);
			expect(host.records).toContainEqual(
				expect.objectContaining({ type: "layer_event", layer: "healthy", name: "mounted" }),
			);
			expect(host.records.some((record) => record.type === "layer_diagnostic" && record.layer === "healthy")).toBe(
				false,
			);
		} finally {
			await host.close();
		}
	});
});
