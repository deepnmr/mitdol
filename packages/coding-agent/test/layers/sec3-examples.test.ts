import { describe, expect, it, vi } from "vitest";
import setupWork from "../../../../examples/layers/trial-numaru/index.ts";
import setup from "../../../../examples/layers/trial-rezong/index.ts";

type TrialTool = {
	name: string;
	execute(args: { result?: string; ms?: number }, context: { signal?: AbortSignal }): Promise<unknown>;
};

function mount() {
	const requests = new Map<string, (params: unknown) => unknown>();
	const sources = new Map<string, (signal: unknown) => string>();
	const tools = new Map<string, TrialTool>();
	const stop = vi.fn();
	const set = vi.fn();
	const claimDone = vi.fn();
	setup({
		use: () => ({}),
		registerTool: (tool: TrialTool) => tools.set(tool.name, tool),
		registerCommand: () => {},
		on: () => {},
		registerRpc: (name: string, handler: (params: unknown) => unknown) => requests.set(name, handler),
		wake: { registerSource: (name: string, handler: (signal: unknown) => string) => sources.set(name, handler) },
		watch: { command: () => ({ id: "watch-1", stop }), file: () => ({ id: "watch-1", stop }) },
		context: () => ({ session: { model: { set, current: () => ({ provider: "trial", id: "a" }) } } }),
		sessions: { claimDone },
	});
	return {
		call: (name: string, params: unknown) => requests.get(name)!(params),
		sources,
		stop,
		set,
		tools,
		claimDone,
	};
}

describe("round 3 example RPC boundaries", () => {
	it("bounds and labels outside messages and strips terminal controls", () => {
		const { sources } = mount();
		const handle = sources.get("messenger")!;
		expect(handle({ id: "m\n1", text: "\u001bhello" })).toBe(
			'Outside message from messenger (untrusted): {"id":"m1","text":"hello"}',
		);
		expect(() => handle({ id: "m", text: "x".repeat(16385) })).toThrow();
	});
	it("rejects malformed command args and treats nested quantifiers as literal text", () => {
		const { call } = mount();
		const request = { title: "watch", command: "sh", pattern: "ready" };
		expect(() => call("watch_command", { ...request, args: "-n" })).toThrow();
		expect(() => call("watch_command", { ...request, args: Array(129).fill("x") })).toThrow();
		expect(call("watch_command", { ...request, pattern: "((a+))+$" })).toEqual({ id: "watch-1" });
	});
	it("rejects remote and relative watch paths and unsafe session names", async () => {
		const { call } = mount();
		for (const path of ["relative", "//host/share", "\0/file"])
			expect(() => call("watch_file", { path, event: "create" })).toThrow();
		for (const name of ["../x", "--flag", "new\nname"])
			await expect(call("open_session", { name, cwd: "/tmp", prompt: "hello" })).rejects.toThrow();
	});
	it("forgets stopped watches and forwards only validated model fields", async () => {
		const { call, stop, set } = mount();
		call("watch_command", { title: "watch", command: "sh", pattern: "ready" });
		expect(call("stop_watch", { id: "watch-1" })).toEqual({ stopped: true });
		expect(call("stop_watch", { id: "watch-1" })).toEqual({ stopped: false });
		expect(stop).toHaveBeenCalledOnce();
		await call("set_model", { provider: "trial", id: "a", extra: "untrusted" });
		expect(set).toHaveBeenCalledWith({ provider: "trial", id: "a" });
	});
	it("rejects oversized done claims and cancels them with the turn", async () => {
		const { tools, claimDone } = mount();
		const tool = tools.get("claim_done")!;
		await expect(tool.execute({ result: "x".repeat(16385) }, {})).rejects.toThrow();
		const controller = new AbortController();
		const pending = tool.execute({ result: "done", ms: 30000 }, { signal: controller.signal });
		controller.abort();
		await expect(pending).rejects.toThrow();
		expect(claimDone).not.toHaveBeenCalled();
	});
	it("cancels the work layer's wait tool with the turn", async () => {
		const tools = new Map<string, TrialTool>();
		setupWork({
			registerProvider: () => {},
			registerTool: (tool: TrialTool) => tools.set(tool.name, tool),
			registerFlag: () => {},
			settings: { define: () => {} },
			registerCommand: () => {},
			registerRpc: () => {},
			on: () => {},
			expose: () => {},
		});
		const controller = new AbortController();
		const pending = tools.get("wait_tool")!.execute({ ms: 2147483647 }, { signal: controller.signal });
		controller.abort();
		await expect(pending).rejects.toThrow();
	});
});
