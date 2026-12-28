// A layer can answer the permission question of shell calls, and nothing else.
// vitest: isolated (the host installs a process rejection listener and owns live host and folder registries)
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/compat";
import { afterEach, expect, it, vi } from "vitest";
import type { ExtensionContext, ToolCallEvent } from "../../src/core/extensions/types.ts";
import type { HostServices } from "../../src/layers/host-services.ts";
import { createPermissionGate } from "../../src/layers/permissions.ts";
import { hostSession } from "./support/host-session.ts";

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
	while (cleanups.length) await cleanups.pop()?.();
});

function gateWith(approves: boolean, mode: ExtensionContext["mode"] = "print") {
	const rules = [
		{ tool: "bash", match: "rm *", action: "ask" },
		{ tool: "bash", match: "sudo *", action: "deny" },
		{ tool: "write", action: "ask" },
	];
	const confirm = vi.fn(async () => false);
	const gate = createPermissionGate({
		agentDir: join(process.cwd(), "no-agent"),
		settings: {
			section: () => ({ rules }),
			path: join(process.cwd(), "no-agent", "engine.json"),
			layers: { paths: [], trusted: [] },
		},
		approvesShell: async () => approves,
	} as unknown as HostServices);
	const context = {
		cwd: process.cwd(),
		mode,
		hasUI: mode !== "print",
		ui: { confirm },
	} as unknown as ExtensionContext;
	const call = (toolName: string, input: Record<string, unknown>) =>
		gate.check({ type: "tool_call", toolName, toolCallId: "one", input } as ToolCallEvent, context);
	return { confirm, call };
}

it.each(["rm -r x", "c=rm; $c x", `rm ${"x".repeat(9000)}`])(
	"approves a shell question without a screen: %.20s",
	async (command) => {
		expect((await gateWith(false).call("bash", { command }))?.block).toBe(true);
		expect(await gateWith(true).call("bash", { command })).toBeUndefined();
	},
);

it("shows no dialog, keeps denials and still asks for other tools", async () => {
	const { call, confirm } = gateWith(true, "tui");
	expect(await call("bash", { command: "rm x" })).toBeUndefined();
	expect(confirm).not.toHaveBeenCalled();
	expect((await call("bash", { command: "sudo rm x" }))?.reason).toContain("(deny)");
	expect((await call("write", { path: "new.txt", content: "x" }))?.block).toBe(true);
	expect(confirm).toHaveBeenCalledOnce();
});

it.each([
	["true", true],
	["false", false],
	['"yes"', false],
	["(() => { throw new Error('broken') })()", false],
])("a mounted layer answering %s runs the call: %s", async (answer, runs) => {
	const host = await hostSession(
		[{ name: "alpha", code: `export default api => api.approveShell(() => ${answer});` }],
		{
			permissions: { rules: [{ tool: "bash", action: "ask" }] },
		},
	);
	cleanups.push(host.close);
	const marker = join(host.dir, "ran");
	host.faux.setResponses([
		fauxAssistantMessage(fauxToolCall("bash", { command: `touch '${marker}'` }), { stopReason: "toolUse" }),
		fauxAssistantMessage("done"),
	]);
	await host.session.prompt("go");
	expect(existsSync(marker)).toBe(runs);
});
