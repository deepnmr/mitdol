// Widget draw failures are diagnostics, never quarantine strikes.
// vitest: isolated (the real host owns process listeners and live registries)
import { describe, expect, it } from "vitest";
import type { ExtensionUIContext } from "../../src/core/extensions/types.ts";
import { hostSession } from "./support/host-session.ts";

describe("widget draw quarantine", () => {
	it("does not quarantine alternating failed and successful draws", async () => {
		let factory!: () => { render(width: number): string[] };
		const host = await hostSession(
			[
				{
					name: "widget",
					code: `export default api => {
			api.on("session_start", (_event, context) => {
				let draw = 0;
				context.ui.setWidget("alternating", () => {
					if (++draw % 2) throw new Error("draw failure");
					return ["ok"];
				});
			});
		}`,
				},
			],
			{ layers: { quarantineAfter: 1 } },
			{
				uiContext: {
					setWidget: (_key: string, value: unknown) => {
						factory = value as typeof factory;
					},
				} as ExtensionUIContext,
			},
		);
		try {
			const widget = factory();
			for (let draw = 0; draw < 12; draw++) widget.render(80);
			expect(
				host.records.filter((record) => record.type === "layer_diagnostic" && record.where === "ui:alternating"),
			).toHaveLength(6);
			expect(
				host.records.some((record) => record.type === "layer_diagnostic" && record.code === "LAYER_QUARANTINED"),
			).toBe(false);
		} finally {
			await host.close();
		}
	});
});
