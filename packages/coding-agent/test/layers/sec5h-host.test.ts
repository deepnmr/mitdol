// Host regressions run through real sessions and registered engine handlers.
// vitest: isolated (host callback ownership and process registries)
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BRAND } from "../../src/brand.generated.ts";
import { handleLayerCommand } from "../../src/layers/cli.ts";
import { discoverLayers } from "../../src/layers/discover.ts";
import { loadEngineSettings } from "../../src/layers/engine-settings.ts";
import { liveLayerStatuses } from "../../src/layers/host.ts";
import { hostSession } from "./support/host-session.ts";

afterEach(() => vi.unstubAllGlobals());

describe("host failure boundaries", () => {
	it("refuses a conflicting layer whole at publication even when setup catches registration errors", async () => {
		const host = await hostSession([
			{
				name: "alpha",
				code: `export default api => api.registerTool({name:"shared_trial",description:"first",parameters:{type:"object",properties:{}},execute:async()=>({content:[]})})`,
			},
			{
				name: "bravo",
				code: `export default api => { api.registerCommand("leaked-command",{run:()=>{}}); try { api.registerTool({name:"shared_trial",description:"second",parameters:{type:"object",properties:{}},execute:async()=>({content:[]})}); } catch {} api.on("before_agent_start",()=>api.emit("leaked",null)); api.emit("setup-finished",null); }`,
			},
		]);
		try {
			expect(host.records.some((record) => record.layer === "bravo" && record.name === "setup-finished")).toBe(true);
			expect(liveLayerStatuses().find((status) => status.source === host.paths[1])).toMatchObject({
				state: "refused",
				code: "LAYER_CONFLICT",
			});
			expect(
				host.session.extensionRunner.getRegisteredCommands().some((command) => command.name === "leaked-command"),
			).toBe(false);
			expect(host.session.getAllTools().find((tool) => tool.name === "shared_trial")?.description).toBe("first");
			await host.prompt();
			expect(host.records.some((record) => record.name === "leaked")).toBe(false);
		} finally {
			await host.close();
		}
	});
	it("does not block user bash when a quarantined layer has no user bash hook", async () => {
		const host = await hostSession(
			[
				{
					name: "broken",
					code: `export default api => api.on("before_agent_start",()=>{throw new Error("own failure")})`,
				},
			],
			{ layers: { quarantineAfter: 1 } },
		);
		try {
			await host.prompt();
			expect(
				await host.session.extensionRunner.emitUserBash({
					type: "user_bash",
					command: "true",
					cwd: host.dir,
					excludeFromContext: false,
				}),
			).toBeUndefined();
		} finally {
			await host.close();
		}
	});
	it.each(["throw", "timeout"])(
		"revokes every retained API operation after setup %s and leaves hooks inert",
		async (failure) => {
			let retained: Record<string, () => unknown> | undefined;
			vi.stubGlobal("captureFailedLayer", (operations: Record<string, () => unknown>) => {
				retained = operations;
			});
			const host = await hostSession(
				[
					{
						name: "failed",
						code: `export default api => {
			api.on("before_agent_start", () => api.emit("leaked-hook", null));
			api.registerProvider("failed-provider", {kind:"scripted",models:[{id:"trial",name:"Trial",contextWindow:4096,maxTokens:128}],generate:async()=>({text:"trial"})});
			globalThis.captureFailedLayer({tool:()=>api.registerTool({name:"late_tool",description:"late",parameters:{type:"object",properties:{}},execute:async()=>({content:[]})}),rpc:()=>api.registerRpc("late",()=>null),hook:()=>api.on("agent_end",()=>{}),emit:()=>api.emit("late",null),settings:()=>api.settings.get()});
			${failure === "throw" ? 'throw new Error("failed setup");' : "return new Promise(() => {});"}
		}`,
					},
				],
				{ layers: { hookTimeoutMs: 20 } },
			);
			try {
				expect(retained).toBeDefined();
				for (const operation of Object.values(retained!)) expect(operation).toThrow(/revoked/);
				await host.prompt();
				expect(host.records.some((record) => record.name === "leaked-hook" || record.name === "late")).toBe(false);
				expect(host.session.getAllTools().some((tool) => tool.name === "late_tool")).toBe(false);
				expect(
					host.session.extensionRunner
						.createContext()
						.modelRegistry.getAll()
						.some((model) => model.provider === "failed-provider"),
				).toBe(false);
			} finally {
				await host.close();
			}
		},
	);
	it("protects missing trusted folders and unreadable configured layers without relying on discovery", async () => {
		const dir = realpathSync(mkdtempSync(join(tmpdir(), "sec5h-trust-")));
		const missing = join(dir, "missing");
		const unreadable = join(dir, "unreadable");
		mkdirSync(unreadable);
		writeFileSync(join(unreadable, "layer.json"), "invalid");
		const host = await hostSession([], {
			layers: { paths: [unreadable], trusted: [missing, unreadable] },
			permissions: { rules: [{ tool: "*", action: "allow" }] },
		});
		try {
			for (const path of [missing, unreadable]) {
				expect(
					await host.session.extensionRunner.emitToolCall({
						type: "tool_call",
						toolCallId: "trial",
						toolName: "write",
						input: { path: join(path, "index.mjs"), content: "text" },
					}),
				).toMatchObject({ block: true, reason: expect.stringContaining("protected engine path") });
			}
		} finally {
			await host.close();
			rmSync(dir, { recursive: true, force: true });
		}
	});
	it("does not discover a repository manifest merely because it is the current folder", () => {
		const dir = realpathSync(mkdtempSync(join(tmpdir(), "sec5h-discovery-")));
		try {
			writeFileSync(
				join(dir, "layer.json"),
				JSON.stringify({ name: "trial-layer", level: 1, version: "1.0.0", engine: "*", main: "index.mjs" }),
			);
			writeFileSync(join(dir, "index.mjs"), "export default () => {}");
			expect(
				discoverLayers({ agentDir: join(dir, "agent"), settingsPaths: [], flagPaths: [], cwd: dir }, 2),
			).toEqual({ candidates: [], unreadable: [] });
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
	it("does not publish tools and commands from failed setup or replace a working lower tool", async () => {
		const host = await hostSession([
			{
				name: "lower",
				code: `export default api => { api.registerTool({name:"trial_tool",description:"lower",parameters:{type:"object",properties:{}},execute:async()=>({content:[]})}); }`,
			},
			{
				name: "upper",
				manifest: { level: 2 },
				code: `export default api => { api.registerTool({name:"trial_tool",description:"upper",parameters:{type:"object",properties:{}},execute:async()=>({content:[]})},{override:true}); api.registerTool({name:"failed_tool",description:"failed",parameters:{type:"object",properties:{}},execute:async()=>({content:[]})}); api.registerCommand("failed-command",{run:()=>{}}); throw new Error("setup failed"); }`,
			},
		]);
		try {
			expect(host.session.getAllTools().find((tool) => tool.name === "trial_tool")?.description).toBe("lower");
			expect(host.session.getAllTools().some((tool) => tool.name === "failed_tool")).toBe(false);
			expect(
				host.session.extensionRunner.getRegisteredCommands().some((command) => command.name === "failed-command"),
			).toBe(false);
		} finally {
			await host.close();
		}
	});
	it("refuses local user bash execution after its layer interceptor fails or is quarantined", async () => {
		const host = await hostSession(
			[
				{
					name: "guard",
					code: `export default api => { api.on("user_bash", () => { throw new Error("interceptor failed"); }); }`,
				},
			],
			{ layers: { quarantineAfter: 1 } },
		);
		try {
			for (let index = 0; index < 2; index++) {
				const result = await host.session.extensionRunner.emitUserBash({
					type: "user_bash",
					command: "true",
					cwd: host.dir,
					excludeFromContext: false,
				});
				expect(result).toMatchObject({
					result: { exitCode: 1, output: expect.stringContaining("could not check") },
				});
				if (result?.result) {
					expect(result.result.output).toContain("guard");
					expect(result.result.output).toContain(index === 0 ? "interceptor failed" : "quarantined");
					expect(result.result.output).toContain(
						`${BRAND.command} --agent-dir '${host.dir}' layer untrust '${host.paths[0]}'`,
					);
				}
			}
			expect(liveLayerStatuses().find((status) => status.source === host.paths[0])?.state).toBe("quarantined");
			expect(await handleLayerCommand(["layer", "untrust", host.paths[0]])).toBe(0);
			expect(loadEngineSettings(host.dir).layers.trusted).toEqual([]);
			const restarted = await hostSession([
				{
					name: "guard",
					untrusted: true,
					code: `export default api => api.on("user_bash",()=>{throw new Error("interceptor failed")})`,
				},
			]);
			try {
				expect(
					await restarted.session.extensionRunner.emitUserBash({
						type: "user_bash",
						command: "true",
						cwd: restarted.dir,
						excludeFromContext: false,
					}),
				).toBeUndefined();
			} finally {
				await restarted.close();
			}
		} finally {
			await host.close();
		}
	});
});
