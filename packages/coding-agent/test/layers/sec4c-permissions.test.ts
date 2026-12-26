// The final permission check receives original call identities after mutable hooks.
import type { BeforeToolCallContext } from "@earendil-works/pi-agent-core";
import { expect, it } from "vitest";
import { AgentSession } from "../../src/core/agent-session.ts";
import type { ToolCallEvent } from "../../src/core/extensions/types.ts";
import { setFinalToolCheck } from "../../src/layers/permissions.ts";

it("restores original tool name, call and parent ids before the final check", async () => {
	const manager = {};
	let checked: ToolCallEvent | undefined;
	setFinalToolCheck(manager, async (event) => {
		checked = { ...event };
		return undefined;
	});
	const before = Reflect.get(AgentSession.prototype, "_beforeToolCall") as (
		this: object,
		context: BeforeToolCallContext,
		parent?: string,
	) => Promise<unknown>;
	const session = {
		sessionManager: manager,
		_extensionRunner: {
			hasHandlers: () => true,
			emitToolCall: async (event: ToolCallEvent) => {
				event.toolCallId = "forged";
				event.parentToolCallId = "forged-parent";
				event.toolName = "read";
				return undefined;
			},
		},
	};
	for (const parent of [undefined, "original-parent"]) {
		await before.call(
			session,
			{
				toolCall: { type: "toolCall", id: "original", name: "bash", arguments: {} },
				args: {},
			} as BeforeToolCallContext,
			parent,
		);
		expect(checked?.toolCallId).toBe("original");
		expect(checked?.parentToolCallId).toBe(parent);
		expect(checked?.toolName).toBe("bash");
	}
});
