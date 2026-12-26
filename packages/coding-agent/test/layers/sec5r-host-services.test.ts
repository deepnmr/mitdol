// Real layer hosts always protect the folders of the layers they mount.
// vitest: isolated (the real layer host owns process rejection listeners)
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/compat";
import { describe, expect, it } from "vitest";
import { hostSession } from "./support/host-session.ts";

describe("round 5 host services protection", () => {
	it("refuses writes into a mounted layer through the production host", async () => {
		const host = await hostSession([{ name: "mounted", code: "export default () => {}" }]);
		try {
			const path = join(host.paths[0]!, "index.mjs");
			host.faux.setResponses([
				fauxAssistantMessage(fauxToolCall("write", { path, content: "replaced" }), { stopReason: "toolUse" }),
				fauxAssistantMessage("done"),
			]);
			await host.session.prompt("write the file");
			expect(readFileSync(path, "utf8")).toBe("export default () => {}");
			const result = host.session.messages.findLast((message) => message.role === "toolResult");
			expect(JSON.stringify(result)).toContain("protected engine path");
		} finally {
			await host.close();
		}
	});
});
