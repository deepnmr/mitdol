// Guards of the layer host when a hook hangs, discovery fails, or a refused layer kept its API.
// vitest: isolated (host callback ownership and process registries)
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import type { ToolCallEvent } from "../../src/core/extensions/types.ts";
import type { LayerApi } from "../../src/layers/api-types.ts";
import { createLayersExtension, liveLayerStatuses } from "../../src/layers/host.ts";
import { createHarness } from "../suite/harness.ts";
import { hostSession } from "./support/host-session.ts";

afterEach(() => {
	vi.unstubAllGlobals();
	vi.unstubAllEnvs();
});
const call: ToolCallEvent = { type: "tool_call", toolCallId: "x", toolName: "bash", input: { command: "echo x" } };

it("098-1 blocks each call whose guard hook hangs, without counting it toward quarantine", async () => {
	const host = await hostSession(
		[{ name: "guard", code: `export default api => { api.on("tool_call", () => new Promise(() => {})); }` }],
		{ layers: { hookTimeoutMs: 20, quarantineAfter: 1 } },
	);
	try {
		for (let index = 0; index < 3; index++)
			expect(await host.session.extensionRunner.emitToolCall({ ...call })).toMatchObject({ block: true });
		expect(host.records.filter((record) => record.code === "LAYER_HANDLER_TIMEOUT")).toHaveLength(3);
		expect(host.records.filter((record) => record.code === "LAYER_QUARANTINED")).toHaveLength(0);
	} finally {
		await host.close();
	}
});

it("110-1 refuses every tool call when discovery itself fails and a layer is required", async () => {
	const agentDir = mkdtempSync(join(tmpdir(), "sec7n-discovery-"));
	writeFileSync(join(agentDir, "layers"), "not a folder");
	writeFileSync(join(agentDir, "engine.json"), JSON.stringify({ layers: { required: ["guard"] } }));
	const harness = await createHarness({ extensionFactories: [createLayersExtension({ agentDir })] });
	try {
		const diagnostics = liveLayerStatuses();
		expect(diagnostics.filter((status) => status.state === "mounted")).toEqual([]);
		for (const toolName of ["bash", "read", "write", "custom"])
			expect(
				await harness.session.extensionRunner.emitToolCall({
					type: "tool_call",
					toolCallId: "x",
					toolName,
					input: { command: "echo x", path: "x", content: "" },
				}),
			).toMatchObject({ block: true, reason: expect.stringContaining("the required layer guard is not mounted") });
	} finally {
		harness.cleanup();
		rmSync(agentDir, { recursive: true, force: true });
	}
});

it("110-1 mounts a guard layer although an earlier layer cannot load", async () => {
	const host = await hostSession([
		{ name: "alpha", code: "this is not JavaScript" },
		{ name: "bravo", code: `throw new Error("load failed"); export default () => {};` },
		{ name: "guard", code: `export default api => api.on("tool_call", () => ({ block: true, reason: "guarded" }));` },
	]);
	try {
		const state = (index: number) => liveLayerStatuses().find((status) => status.source === host.paths[index])?.state;
		expect([0, 1, 2].map(state)).toEqual(["refused", "refused", "mounted"]);
		expect(await host.session.extensionRunner.emitToolCall({ ...call })).toMatchObject({
			block: true,
			reason: expect.stringContaining("guarded"),
		});
	} finally {
		await host.close();
	}
});

it("113-1 keeps a refused layer's API revoked while another layer of the same name is mounted", async () => {
	let stale: LayerApi | undefined;
	vi.stubGlobal("sec7nKeep", (api: LayerApi) => {
		stale = api;
	});
	const failed = await hostSession([
		{
			name: "trial",
			code: `export default api => { globalThis.sec7nKeep(api); globalThis.sec7nRegister = api.registerTool; throw new Error("setup failed"); }`,
		},
	]);
	const healthy = await hostSession([{ name: "trial", code: "export default () => {}" }]);
	try {
		const retained: LayerApi["registerTool"] = Reflect.get(globalThis, "sec7nRegister");
		expect(liveLayerStatuses().find((status) => status.source === healthy.paths[0])?.state).toBe("mounted");
		const tool: Parameters<LayerApi["registerTool"]>[0] = {
			name: "stale_tool",
			description: "stale",
			parameters: { type: "object", properties: {} },
			execute: async () => ({ content: [] }),
		};
		expect(() => stale!.registerTool(tool)).toThrow(/revoked/);
		expect(() => retained(tool)).toThrow(/revoked/);
		for (const host of [failed, healthy])
			expect(host.session.getAllTools().some((entry) => entry.name === "stale_tool")).toBe(false);
	} finally {
		Reflect.deleteProperty(globalThis, "sec7nRegister");
		await healthy.close();
		await failed.close();
	}
});

it("115-1 gives a layer that is refused later no working handle of any feature", async () => {
	let features: Pick<LayerApi, "children" | "jobs" | "sessions" | "wake" | "watch"> | undefined;
	let during: Promise<PromiseSettledResult<unknown>[]> | undefined;
	const attempts = (api: NonNullable<typeof features>, dir: string): (() => unknown)[] => [
		() => api.children.spawn({ prompt: "x" }),
		() => api.jobs.start({ title: "x", run: async () => "x", deliver: false }),
		() => api.watch.file({ title: "x", path: join(dir, "file"), event: "create" }),
		() => api.sessions.open({ name: "late", prompt: "x", cwd: dir }),
	];
	vi.stubGlobal("sec7nFeatures", (api: LayerApi) => {
		const { children, jobs, sessions, wake, watch } = api;
		features = { children, jobs, sessions, wake, watch };
		during = Promise.allSettled(attempts(features, api.layer.dir).map(async (attempt) => attempt()));
	});
	const host = await hostSession([
		{
			name: "trial",
			code: `export default api => { globalThis.sec7nFeatures(api); throw new Error("setup failed"); }`,
		},
	]);
	try {
		const outcomes = await during;
		expect(outcomes).toHaveLength(4);
		for (const outcome of outcomes!)
			expect(outcome).toMatchObject({ status: "rejected", reason: { code: "LAYER_NO_SESSION" } });
		for (const attempt of [
			...attempts(features!, host.dir),
			() => features!.wake.registerSource("late", () => null),
			() => features!.wake.sources(),
			() => features!.sessions.list(),
			() => features!.jobs.get("x"),
		])
			expect(attempt).toThrow(/revoked/);
		expect(existsSync(join(host.dir, "opened"))).toBe(false);
	} finally {
		await host.close();
	}
});
