// A child's parent guard includes the parent's final permission check.
import { expect, it } from "vitest";
import { getParentTools } from "../../src/layers/parent-tool-check.ts";
import { setFinalToolCheck } from "../../src/layers/permissions.ts";
import { createFakeHost } from "./support/fake-host.ts";

it("refuses a child's named parent tool denied by the parent's final permission rules", async () => {
	const fixture = await createFakeHost();
	try {
		const manager = fixture.host.extensionContext()!.sessionManager;
		setFinalToolCheck(manager, async (event) =>
			event.toolName === "parent_private" ? { block: true, reason: "parent permission denied" } : undefined,
		);
		const guard = getParentTools(manager)!;
		expect(
			await guard.check({ type: "tool_call", toolName: "parent_private", toolCallId: "child-call", input: {} }),
		).toEqual({ block: true, reason: "parent permission denied" });
	} finally {
		await fixture.dispose();
	}
});
