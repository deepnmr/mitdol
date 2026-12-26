import { existsSync } from "node:fs";
import { join, parse } from "node:path";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/compat";
import { describe, expect, it } from "vitest";
import { createChildrenFeature } from "../../src/layers/children.ts";
import { createFakeHost, testLayer } from "./support/fake-host.ts";

describe("child guard inheritance", () => {
	it("runs a parent's ordinary extension tool_call guard", async () => {
		const fixture = await createFakeHost();
		fixture.host.agentDir = join(fixture.dir, "agent-settings");
		const children = createChildrenFeature(fixture.host);
		try {
			fixture.host.pi.on("tool_call", () => ({ block: true, reason: "parent extension guard" }));
			const marker = join(fixture.dir, "blocked");
			let result = "";
			fixture.faux.setResponses([
				fauxAssistantMessage(fauxToolCall("bash", { command: `touch '${marker}'` }), { stopReason: "toolUse" }),
				(transcript) => {
					result = transcript.messages
						.filter((message) => message.role === "toolResult")
						.flatMap((message) => message.content)
						.filter((part) => part.type === "text")
						.map((part) => part.text)
						.join("");
					return fauxAssistantMessage("done");
				},
			]);
			await children.forLayer(testLayer).spawn({ prompt: "run" }).result();
			expect(result).toContain("parent extension guard");
			expect(existsSync(marker)).toBe(false);
		} finally {
			await children.dispose();
			await fixture.dispose();
		}
	});
	it("refuses the filesystem root as cwd", async () => {
		const fixture = await createFakeHost();
		const children = createChildrenFeature(fixture.host);
		try {
			const result = await children
				.forLayer(testLayer)
				.spawn({ prompt: "run", cwd: parse(fixture.dir).root })
				.result();
			expect(result).toMatchObject({ state: "failed", error: expect.stringContaining("Child cwd refused") });
		} finally {
			await children.dispose();
			await fixture.dispose();
		}
	});
});
