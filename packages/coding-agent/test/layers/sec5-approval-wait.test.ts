// The RPC gate owns the deadline, independent of the client's ability to time out a dialog.
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExtensionContext, ExtensionUIDialogOptions, ToolCallEvent } from "../../src/core/extensions/types.ts";
import type { HostServices } from "../../src/layers/host-services.ts";
import { createPermissionGate } from "../../src/layers/permissions.ts";

beforeEach(() => {
	vi.useFakeTimers();
});
afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

function fixture(confirmTimeoutSeconds?: unknown, mode: ExtensionContext["mode"] = "rpc") {
	const input = new PassThrough();
	vi.spyOn(process, "stdin", "get").mockReturnValue(input as unknown as typeof process.stdin);
	const output = vi.fn();
	const gate = createPermissionGate({
		agentDir: process.cwd(),
		settings: { section: () => ({ default: "ask", confirmTimeoutSeconds }) },
		onSessionStart: (listener: () => void) => listener(),
		emitOutput: output,
	} as unknown as HostServices);
	const answer = Promise.withResolvers<boolean>();
	const confirm = vi.fn((_title: string, _message: string, _options?: ExtensionUIDialogOptions) => answer.promise);
	const ctx = { cwd: process.cwd(), mode, hasUI: mode !== "print", ui: { confirm } } as unknown as ExtensionContext;
	const event: ToolCallEvent = {
		type: "tool_call",
		toolName: "bash",
		toolCallId: "wait",
		input: { command: "echo ok" },
	};
	return {
		gate,
		input,
		output,
		confirm,
		answer,
		check: () => gate.check(event, ctx),
		recheck: () => gate.recheck(event, ctx),
	};
}

it.each(["a\nb", "a\rb", "a\u0000b", "a\u001fb", "a\u007fb", "a\u009fb", "a\u2028b", "a\u2029b"])(
	"r04-084-m1 refuses invalid name %j before matching",
	async (toolName) => {
		for (const rules of [[], [{ tool: "*", action: "deny" }]]) {
			const gate = createPermissionGate({
				agentDir: process.cwd(),
				settings: { section: () => ({ rules }) },
			} as unknown as HostServices);
			const result = await gate.check({ type: "tool_call", toolName, toolCallId: "bad-name", input: {} }, {
				cwd: process.cwd(),
			} as ExtensionContext);
			expect(result?.block).toBe(true);
			expect(result?.reason).toContain("invalid tool name");
			expect(result?.reason).not.toContain(toolName);
		}
	},
);

describe("RPC approval lifecycle", () => {
	it.each([undefined, 5, 3600, 4, 3601, 12.5, "x"])(
		"validates %j, with an independent deadline and no revival",
		async (value) => {
			const { gate, output, check, confirm, answer, recheck } = fixture(value);
			const valid = value === 5 || value === 3600;
			const seconds = valid ? value : 300;
			if (value !== undefined && !valid) {
				expect(gate.problems()[0]).toContain("permissions.confirmTimeoutSeconds");
				expect(output).toHaveBeenCalledWith({ type: "permission_settings_problem", problems: gate.problems() });
			} else expect(gate.problems()).toEqual([]);
			const done = vi.fn();
			const result = check().then(done);
			await vi.advanceTimersByTimeAsync(seconds * 1000 - 1);
			expect(confirm).toHaveBeenCalledOnce();
			expect(done).not.toHaveBeenCalled();
			await vi.advanceTimersByTimeAsync(1);
			expect(done).toHaveBeenCalledWith({
				block: true,
				reason: expect.stringContaining(`no answer within ${seconds} seconds`),
			});
			expect(done.mock.calls[0][0].reason).toContain("permissions.confirmTimeoutSeconds");
			expect(confirm.mock.calls[0][2]?.signal?.aborted).toBe(true);
			answer.resolve(true);
			await result;
			expect((await recheck())?.block).toBe(true);
			expect(done).toHaveBeenCalledOnce();
		},
	);
	it.each(["end", "close", "error"])("rejects immediately on %s and cleans up the request", async (event) => {
		const { input, check, confirm, answer } = fixture();
		const done = vi.fn();
		void check().then(done);
		await vi.advanceTimersByTimeAsync(0);
		expect(input.listenerCount(event)).toBeGreaterThan(0);
		input.emit(event);
		await vi.advanceTimersByTimeAsync(0);
		expect(done).toHaveBeenCalledWith({ block: true, reason: expect.stringContaining("closed") });
		expect(confirm.mock.calls[0][2]?.signal?.aborted).toBe(true);
		expect(input.listenerCount("end")).toBe(0);
		expect(vi.getTimerCount()).toBe(0);
		answer.resolve(true);
	});
	it("returns an on-time approval and removes listeners", async () => {
		const { input, check, answer } = fixture(5);
		const result = check();
		await vi.advanceTimersByTimeAsync(4999);
		answer.resolve(true);
		expect(await result).toBeUndefined();
		expect(input.listenerCount("close")).toBe(0);
		expect(vi.getTimerCount()).toBe(0);
	});
	it.each(["print", "rpc"] as const)("does not ask when %s has no usable screen", async (mode) => {
		const { input, check, confirm } = fixture(5, mode);
		if (mode === "rpc") input.destroy();
		expect((await check())?.reason).toContain("no screen");
		expect(confirm).not.toHaveBeenCalled();
	});
});
