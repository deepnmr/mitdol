// The built-in host mounts real layer folders and contains layer failures in real sessions.
// vitest: isolated (the host installs a process rejection listener and owns live host and folder registries)

import { existsSync } from "node:fs";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/compat";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SessionManager } from "../../src/core/session-manager.ts";
import { LAYER_EVENT_NAMES } from "../../src/layers/events.ts";
import { getModelFallback } from "../../src/layers/fallback.ts";
import { liveLayerStatuses } from "../../src/layers/host.ts";
import { dispatchLayerRpc, subscribeLayerOutput } from "../../src/layers/output.ts";
import { hostSession } from "./support/host-session.ts";

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
	while (cleanups.length) await cleanups.pop()?.();
});

describe("mount order and levels", () => {
	it("mounts by level then name and exposes only declared lower APIs", async () => {
		const host = await hostSession([
			{
				name: "upper",
				manifest: { level: 2, requires: { alpha: "^1" } },
				code: `export default api => { api.emit("mount", api.layer.name); api.emit("used", api.use("alpha").value); }`,
			},
			{ name: "zulu", code: `export default api => { api.emit("mount", api.layer.name); }` },
			{
				name: "alpha",
				code: `export default api => { api.expose({value: 42}); api.emit("mount", api.layer.name); }`,
			},
		]);
		cleanups.push(host.close);
		expect(host.records.filter((r) => r.name === "mount").map((r) => r.data)).toEqual(["alpha", "zulu", "upper"]);
		expect(host.records).toContainEqual({ type: "layer_event", layer: "upper", name: "used", data: 42 });
		expect(host.records).toContainEqual(
			expect.objectContaining({
				type: "layer_status",
				layers: expect.arrayContaining([expect.objectContaining({ name: "upper", state: "mounted", level: 2 })]),
			}),
		);
	});
});

describe("refusal codes", () => {
	it("refuses invalid, untrusted, incompatible, missing, duplicate and failed layers while answering", async () => {
		const host = await hostSession([
			{ name: "untrusted", untrusted: true, code: `throw new Error("must not load")` },
			{ name: "invalid", manifest: { version: "bad" }, code: "" },
			{ name: "range", manifest: { engine: "^99" }, code: "" },
			{ name: "missing", manifest: { level: 2, requires: { absent: "*" } }, code: "" },
			{ name: "duplicate", code: "export default () => {}" },
			{ name: "duplicate", code: "export default () => {}" },
			{ name: "broken", code: `export default () => { throw new Error("setup broke") }` },
			{ name: "dependent", manifest: { level: 2, requires: { broken: "*" } }, code: "export default () => {}" },
			{ name: "rejected", code: `export default async () => { throw "setup rejected" }` },
			{ name: "no-export", code: "export const value = 1" },
			{ name: "timed-out", code: "export default () => new Promise(() => {})" },
		]);
		cleanups.push(host.close);
		const statuses = liveLayerStatuses().filter((s) => s.source.startsWith(host.dir));
		for (const [name, code] of Object.entries({
			untrusted: "LAYER_UNTRUSTED",
			invalid: "LAYER_MANIFEST_INVALID",
			range: "LAYER_ENGINE_API_MISMATCH",
			missing: "LAYER_DEPENDENCY_MISSING",
			dependent: "LAYER_DEPENDENCY_UNAVAILABLE",
			broken: "LAYER_LOAD_FAILED",
			rejected: "LAYER_LOAD_FAILED",
			"no-export": "LAYER_LOAD_FAILED",
			"timed-out": "LAYER_LOAD_FAILED",
		})) {
			expect(
				statuses.find((s) => s.name === name),
				name,
			).toMatchObject({ state: "refused", code });
		}
		expect(statuses).toContainEqual(expect.objectContaining({ name: "duplicate", code: "LAYER_NAME_CONFLICT" }));
		await host.prompt();
		expect(host.session.messages.at(-1)).toMatchObject({ role: "assistant" });
	});
});

describe("RPC dispatch and quarantine", () => {
	it("returns results and diagnostics, then stops calling quarantined hooks and RPC handlers", async () => {
		const host = await hostSession(
			[
				{
					name: "failing",
					code: `export default api => {
				api.registerRpc("echo", (params, context) => ({params, mode: context.mode}));
				api.registerRpc("fail", () => { throw new Error("rpc broke") });
				api.on("before_agent_start", () => { api.emit("called", null); throw new Error("hook broke") });
			}`,
				},
				{
					name: "healthy",
					code: `export default api => { api.on("before_agent_start", () => { api.emit("healthy", null) }); }`,
				},
			],
			{ layers: { quarantineAfter: 2 } },
		);
		cleanups.push(host.close);
		expect(await dispatchLayerRpc({ layer: "failing", method: "echo", params: 7 })).toMatchObject({
			kind: "ok",
			data: { params: 7 },
		});
		expect(await dispatchLayerRpc({ layer: "absent", method: "echo", params: null })).toMatchObject({
			kind: "error",
		});
		expect(await dispatchLayerRpc({ layer: "failing", method: "absent", params: null })).toMatchObject({
			kind: "error",
		});
		expect(await dispatchLayerRpc({ layer: "failing", method: "fail", params: null })).toEqual({
			kind: "error",
			message: "rpc broke",
		});
		// The failed RPC request above is recorded but does not count: a client could otherwise take a layer out
		// of the session by sending requests that fail. Two failures of the layer's own hook quarantine it.
		expect(host.records.filter((r) => r.code === "LAYER_QUARANTINED")).toHaveLength(0);
		await host.prompt();
		await host.prompt();
		await host.prompt();
		expect(host.records.filter((r) => r.name === "called")).toHaveLength(2);
		expect(host.records.filter((r) => r.name === "healthy")).toHaveLength(3);
		expect(host.records.filter((r) => r.code === "LAYER_QUARANTINED")).toHaveLength(1);
		expect(await dispatchLayerRpc({ layer: "failing", method: "echo", params: 1 })).toEqual({
			kind: "error",
			message: "layer failing is quarantined",
		});
		expect(liveLayerStatuses().find((s) => s.source === host.paths[0])).toMatchObject({ state: "quarantined" });
	});
});

describe("registration conflicts", () => {
	it("keeps wake source ownership and scopes RPC methods to their layer", async () => {
		const host = await hostSession([
			{
				name: "alpha",
				code: `export default api => { api.wake.registerSource("shared-source",()=>null); api.registerRpc("same",()=>"alpha"); api.registerRpc("sources",()=>api.wake.sources()) }`,
			},
			{
				name: "bravo",
				code: `export default api => { try { api.wake.registerSource("shared-source",()=>null) } catch(e) { api.emit("wake-conflict",e.code) } api.registerRpc("same",()=>"bravo"); api.registerRpc("sources",()=>api.wake.sources()) }`,
			},
		]);
		cleanups.push(host.close);
		expect(host.records).toContainEqual(
			expect.objectContaining({ layer: "bravo", name: "wake-conflict", data: "LAYER_CONFLICT" }),
		);
		for (const layer of ["alpha", "bravo"]) {
			expect(await dispatchLayerRpc({ layer, method: "same", params: null })).toEqual({ kind: "ok", data: layer });
			expect(await dispatchLayerRpc({ layer, method: "sources", params: null })).toEqual({
				kind: "ok",
				data: layer === "alpha" ? ["shared-source"] : [],
			});
		}
	});

	it("keeps first tool, command, flag, shortcut and provider registrations and permits explicit upper overrides", async () => {
		const code = (value: string, override: boolean) => `export default api => {
			const attempt = (kind, run) => { try { run() } catch (e) { api.emit("conflict", {kind, code: e.code}) } };
			const options = {override: ${override}};
			attempt("tool", () => api.registerTool({name:"shared_tool", description:"shared", parameters:{type:"object",properties:{}}, execute:async () => ({content:[{type:"text",text:"${value}"}]})}, options));
			attempt("command", () => api.registerCommand("shared_command", {run: args => api.emit("command", "${value}:"+args)}, options));
			attempt("flag", () => api.registerFlag("shared-flag", {type:"string",default:"${value}"}, options));
			attempt("shortcut", () => api.registerShortcut("ctrl+shift+j", {run: () => api.emit("shortcut", "${value}")}, options));
			attempt("provider", () => api.registerProvider("host-scripted", {kind:"scripted",models:[{id:"sample",name:"Sample",contextWindow:4096,maxTokens:128}],generate:async () => ({text:"${value}"})}, options));
			api.registerRpc("flags", () => [api.getFlag("shared-flag"), api.getFlag("not-owned")]);
		}`;
		const host = await hostSession([
			{ name: "alpha", code: code("first", false) },
			{ name: "bravo", code: code("second", false) },
			{ name: "upper", manifest: { level: 2 }, code: code("upper", true) },
		]);
		cleanups.push(host.close);
		expect(liveLayerStatuses().find((status) => status.source === host.paths[1])).toMatchObject({
			state: "refused",
			code: "LAYER_CONFLICT",
		});
		expect(host.records.filter((r) => r.layer === "upper" && r.name === "conflict")).toEqual([]);
		await host.session.prompt("/shared_command arguments");
		expect(host.records).toContainEqual(
			expect.objectContaining({ layer: "upper", name: "command", data: "upper:arguments" }),
		);
		expect(await dispatchLayerRpc({ layer: "bravo", method: "flags", params: null })).toMatchObject({
			kind: "error",
		});
		host.faux.setResponses([
			fauxAssistantMessage(fauxToolCall("shared_tool", {}), { stopReason: "toolUse" }),
			fauxAssistantMessage("done"),
		]);
		await host.session.prompt("call shared tool");
		expect(host.session.messages).toContainEqual(
			expect.objectContaining({ role: "toolResult", content: [{ type: "text", text: "upper" }] }),
		);
	});
});

describe("tools and commands contain failures", () => {
	it("sends tool results to the model and records command and tool exceptions", async () => {
		const host = await hostSession([
			{
				name: "tools",
				code: `export default api => {
			api.registerTool({ name:"host_fail", label:"Fail", description:"throws", promptSnippet:"Test failure", parameters:{type:"object",properties:{}}, execute:async (_args, context) => { context.update("progress"); throw new Error("tool broke") } });
			api.registerTool({ name:"host_ok", description:"works", parameters:{type:"object",properties:{}}, execute:async () => ({content:[{type:"text",text:"ok"}],details:{value:1},isError:false}) });
			api.registerCommand("host-fail", {description:"Fails",run:() => { throw new Error("command broke") }});
			api.registerRpc("diagnostics", () => api.diagnostics());
		}`,
			},
		]);
		cleanups.push(host.close);
		await host.session.prompt("/host-fail");
		host.faux.setResponses([
			fauxAssistantMessage([fauxToolCall("host_fail", {}), fauxToolCall("host_ok", {})], { stopReason: "toolUse" }),
			fauxAssistantMessage("survived"),
		]);
		await host.session.prompt("call tools");
		expect(host.session.messages).toContainEqual(
			expect.objectContaining({
				role: "toolResult",
				isError: true,
				content: [expect.objectContaining({ text: expect.stringContaining("tool broke") })],
			}),
		);
		expect(host.records).toContainEqual(
			expect.objectContaining({ code: "LAYER_HANDLER_FAILED", where: "command:host-fail" }),
		);
		expect(host.records).toContainEqual(
			expect.objectContaining({ code: "LAYER_HANDLER_FAILED", where: "tool:host_fail" }),
		);
		expect(await dispatchLayerRpc({ layer: "tools", method: "diagnostics", params: null })).toMatchObject({
			kind: "ok",
			data: expect.arrayContaining([expect.objectContaining({ where: "tool:host_fail" })]),
		});
	});
});

describe("setup-only operations and declared APIs", () => {
	it("rejects invalid registrations atomically and bounds asynchronous handlers", async () => {
		const host = await hostSession(
			[
				{
					name: "boundary",
					code: `export default api => {
			const attempt = (name, run) => { try { run() } catch(e) { api.emit("rejected", {name,code:e.code,message:e.message}) } };
			attempt("context", () => api.context());
			attempt("undeclared", () => api.use("absent"));
			attempt("event", () => api.on("not_an_event", () => {}));
			for (const [name, provider] of [
				["empty", {kind:"scripted",models:[]}],
				["blank", {kind:"scripted",models:[{id:" "}]}],
				["duplicate", {kind:"scripted",models:[{id:"same"},{id:"same"}]}],
				["api", {kind:"endpoint",models:[{id:"model"}],api:" ",baseUrl:"https://example.invalid"}],
				["url", {kind:"endpoint",models:[{id:"model"}],api:"openai-completions",baseUrl:"not a URL"}]
			]) attempt(name, () => api.registerProvider("invalid-"+name, provider));
			api.registerProvider("valid-endpoint", {kind:"endpoint",models:[{id:"model",name:"Model",contextWindow:4096,maxTokens:128}],api:"openai-completions",baseUrl:"https://example.invalid"});
			const off = api.on("before_agent_start", () => { throw new Error("unsubscribed") }); off();
			const offOwn = api.on("model_fallback", () => {}); offOwn();
			api.registerRpc("late", () => {
				attempt("flag", () => api.registerFlag("late",{type:"boolean"}));
				attempt("hook", () => api.on("agent_start",()=>{}));
				attempt("shortcut", () => api.registerShortcut("ctrl+j",{run:()=>{}}));
				return api.context().session.id();
			});
			api.registerRpc("timeout", () => new Promise(() => {}));
			api.on("agent_end", () => new Promise(() => {}));
		}`,
				},
			],
			{ layers: { hookTimeoutMs: 20, quarantineAfter: 10 } },
		);
		cleanups.push(host.close);
		expect(await dispatchLayerRpc({ layer: "boundary", method: "late", params: null })).toMatchObject({
			kind: "ok",
			data: expect.any(String),
		});
		const rejections = host.records.filter((r) => r.name === "rejected");
		expect(rejections).toHaveLength(11);
		expect(rejections).toContainEqual(
			expect.objectContaining({ data: expect.objectContaining({ name: "context", code: "LAYER_NO_SESSION" }) }),
		);
		expect(await dispatchLayerRpc({ layer: "boundary", method: "timeout", params: null })).toMatchObject({
			kind: "error",
			message: expect.stringContaining("did not finish within 20 ms"),
		});
		await host.prompt();
		expect(host.records).toContainEqual(
			expect.objectContaining({ code: "LAYER_HANDLER_TIMEOUT", where: "hook:agent_end" }),
		);
		expect(host.records.filter((r) => r.message === "unsubscribed")).toEqual([]);
	});
});

describe("session replacement", () => {
	it("disconnects RPC at shutdown and reconnects the same layer at the next start", async () => {
		const host = await hostSession(
			[
				{
					name: "restarted",
					code: `export default api => {
			api.wake.registerSource("host-source", () => null);
			api.registerRpc("sources", () => api.wake.sources());
			api.on("session_start", () => api.emit("started", null));
			api.on("session_shutdown", () => api.emit("stopped", null));
		}`,
				},
			],
			{ layers: { hookTimeoutMs: 0 } },
		);
		cleanups.push(host.close);
		const request = { layer: "restarted", method: "sources", params: null };
		expect(await dispatchLayerRpc(request)).toEqual({ kind: "ok", data: ["host-source"] });
		await host.session.extensionRunner.emit({ type: "session_shutdown", reason: "new" });
		expect(await dispatchLayerRpc(request)).toMatchObject({ kind: "error" });
		expect(liveLayerStatuses().filter((s) => s.source.startsWith(host.dir))).toEqual([]);
		await host.session.extensionRunner.emit({ type: "session_start", reason: "new" });
		expect(await dispatchLayerRpc(request)).toEqual({ kind: "ok", data: ["host-source"] });
		expect(host.records.filter((r) => r.name === "started")).toHaveLength(2);
		expect(host.records.filter((r) => r.name === "stopped")).toHaveLength(1);
		expect(host.records.filter((r) => r.type === "layer_status")).toHaveLength(3);
	});
});

describe("hook containment and fallback events", () => {
	it("blocks a tool when its check throws without quarantining model-controlled failures", async () => {
		const host = await hostSession(
			[
				{
					name: "guard",
					code: `export default api => {
			api.on("tool_call", () => { throw new Error("check broke") });
			api.registerTool({name:"guarded_host", description:"guarded",parameters:{type:"object",properties:{}},execute:async()=>{api.emit("executed",null);return {content:[]}}});
		}`,
				},
			],
			{ layers: { quarantineAfter: 1 } },
		);
		cleanups.push(host.close);
		for (let index = 0; index < 2; index++) {
			host.faux.setResponses([
				fauxAssistantMessage(fauxToolCall("guarded_host", {}), { stopReason: "toolUse" }),
				fauxAssistantMessage("done"),
			]);
			await host.session.prompt("call guarded");
		}
		expect(host.records.filter((r) => r.name === "executed")).toEqual([]);
		expect(host.session.messages).toContainEqual(
			expect.objectContaining({
				role: "toolResult",
				content: [expect.objectContaining({ text: expect.stringContaining("failed while checking this call") })],
			}),
		);
		expect(host.records.filter((record) => record.code === "LAYER_QUARANTINED")).toEqual([]);
	});

	it("delivers own events in order and contains a throwing callback", async () => {
		const host = await hostSession(
			[
				{
					name: "alpha",
					code: `export default api => {
				api.registerProvider("fallback-host", {kind:"scripted", models:[{id:"backup",name:"Backup",contextWindow:4096,maxTokens:128}],generate:async()=>({text:"backup"})});
				const off = api.on("model_fallback", () => api.emit("inactive",null)); off();
				api.on("model_fallback", event => {api.emit("fallback",event.reason);throw new Error("fallback hook broke")});
			}`,
				},
				{
					name: "upper",
					manifest: { level: 2 },
					code: `export default api => { api.on("model_fallback", event => api.emit("fallback",event.reason)); }`,
				},
			],
			{ fallbackModels: [{ provider: "fallback-host", id: "backup" }] },
		);
		cleanups.push(host.close);
		const recovery = getModelFallback(host.session.sessionManager);
		expect(recovery).toBeDefined();
		const done = new Promise<void>((resolve, reject) => {
			const timer = setTimeout(() => {
				off();
				reject(new Error("fallback event not delivered"));
			}, 1000);
			const off = subscribeLayerOutput((record) => {
				if (record.layer === "upper" && record.name === "fallback") {
					clearTimeout(timer);
					off();
					resolve();
				}
			});
		});
		expect(
			recovery?.recover({
				...fauxAssistantMessage(""),
				provider: "failed-host",
				model: "primary",
				stopReason: "error",
				errorMessage: "HTTP 500",
			}),
		).toBe(true);
		await done;
		expect(host.records.filter((r) => r.name === "fallback").map((r) => r.layer)).toEqual(["alpha", "upper"]);
		expect(host.records).toContainEqual(
			expect.objectContaining({ code: "LAYER_HANDLER_FAILED", where: "hook:model_fallback" }),
		);
		expect(host.records.filter((r) => r.name === "inactive")).toEqual([]);
	});
});

describe("unhandled rejection attribution", () => {
	it("ignores forged stack attribution outside a layer callback", async () => {
		const host = await hostSession([{ name: "async-owner", code: "export default () => {}" }]);
		cleanups.push(host.close);
		// Call the process listener directly so Vitest's own listener does not mistake the deliberate probe for a test leak.
		const listener = process
			.listeners("unhandledRejection")
			.find((candidate) => candidate.toString().includes("callbackOwner"));
		expect(listener).toBeDefined();
		const reason = new Error("async failure");
		reason.stack = `Error: async failure\n    at ${host.paths[0]}/index.mjs:3:4`;
		listener?.(reason, Promise.resolve());
		const misleading = new Error(`message mentions ${host.paths[0]}/index.mjs:3:4`);
		misleading.stack = `Error: ${misleading.message}\n    at /unrelated/index.mjs:1:2`;
		listener?.(misleading, Promise.resolve());
		const sibling = new Error("sibling folder");
		sibling.stack = `Error: sibling folder\n    at ${host.paths[0]}-other/index.mjs:1:2`;
		listener?.(sibling, Promise.resolve());
		listener?.(new Error("unrelated"), Promise.resolve());
		listener?.("unrelated string", Promise.resolve());
		const stackless = new Error("stackless");
		stackless.stack = undefined;
		listener?.(stackless, Promise.resolve());
		expect(host.records.filter((r) => r.code === "LAYER_UNHANDLED_REJECTION")).toEqual([]);
	});
});

describe("settings diagnostics", () => {
	it("reports malformed feature sections without preventing a response", async () => {
		const host = await hostSession([], {
			fallbackModels: false,
			permissions: { default: "invalid" },
			layers: { trusted: ["relative"] },
		});
		cleanups.push(host.close);
		await host.prompt();
		expect(host.records).toContainEqual(
			expect.objectContaining({
				layer: "engine",
				where: "settings:fallbackModels",
				code: "LAYER_INVALID_REGISTRATION",
			}),
		);
		expect(host.records).toContainEqual(
			expect.objectContaining({
				layer: "engine",
				where: "settings:permissions",
				code: "LAYER_INVALID_REGISTRATION",
			}),
		);
	});
});

describe("session ledger path boundary", () => {
	it("keeps an unsafe session id in memory and reports why no ledger file is written", async () => {
		const host = await hostSession([
			{ name: "ledger-owner", code: `export default api => { api.registerRpc("jobs", () => api.jobs.list()) }` },
		]);
		cleanups.push(host.close);
		await host.session.extensionRunner.emit({ type: "session_shutdown", reason: "new" });
		const getId = vi.spyOn(SessionManager.prototype, "getSessionId").mockReturnValue("../escaped");
		const getFile = vi
			.spyOn(SessionManager.prototype, "getSessionFile")
			.mockReturnValue(join(host.dir, "session.jsonl"));
		try {
			await host.session.extensionRunner.emit({ type: "session_start", reason: "new" });
			expect(host.records).toContainEqual(
				expect.objectContaining({
					code: "LAYER_INVALID_REGISTRATION",
					where: "session",
					message: expect.stringContaining("session id"),
				}),
			);
			expect(existsSync(join(host.dir, "escaped.jsonl"))).toBe(false);
			expect(await dispatchLayerRpc({ layer: "ledger-owner", method: "jobs", params: null })).toEqual({
				kind: "ok",
				data: [],
			});
		} finally {
			getId.mockRestore();
			getFile.mockRestore();
		}
	});
});

describe("runtime registration boundaries", () => {
	it("reads an owned flag, rejects dependencies without an exposed API and times out commands", async () => {
		const host = await hostSession(
			[
				{ name: "lower", code: "export default () => {}" },
				{
					name: "upper",
					manifest: { level: 2, requires: { lower: "*" } },
					code: `export default api => {
				api.registerFlag("host-owned", {type:"boolean",default:true});
				api.registerRpc("flag", () => api.getFlag("host-owned"));
				try { api.use("lower") } catch(e) { api.emit("missing-api", e.code) }
				api.registerCommand("host-timeout", {run: () => new Promise(() => {})});
			}`,
				},
			],
			{ layers: { hookTimeoutMs: 20, quarantineAfter: 1 } },
		);
		cleanups.push(host.close);
		expect(await dispatchLayerRpc({ layer: "upper", method: "flag", params: null })).toEqual({
			kind: "ok",
			data: true,
		});
		expect(host.records).toContainEqual(
			expect.objectContaining({ name: "missing-api", data: "LAYER_API_NOT_DECLARED" }),
		);
		await host.session.prompt("/host-timeout");
		await host.session.prompt("/host-timeout");
		// A command runs when the user asks for it: each time-out is recorded, none counts toward quarantine.
		expect(
			host.records.filter((r) => r.where === "command:host-timeout" && r.code === "LAYER_HANDLER_TIMEOUT"),
		).toHaveLength(2);
		expect(host.records.filter((r) => r.code === "LAYER_QUARANTINED")).toHaveLength(0);
	});
});

describe("event delivery", () => {
	it("passes session, provider, UI, model and turn events through the real runner", async () => {
		const names = LAYER_EVENT_NAMES.filter((name) => name !== "model_fallback");
		const host = await hostSession([
			{
				name: "observer",
				code: `export default api => {
			for (const name of ${JSON.stringify(names)}) api.on(name, () => {api.emit("observed", name)});
			api.registerTool({name:"event_tool",description:"updates",parameters:{type:"object",properties:{}},execute:async (_args,ctx)=>{ctx.update("progress");return {content:[{type:"text",text:"ok"}]}}});
		}`,
			},
		]);
		cleanups.push(host.close);
		host.faux.setResponses([
			fauxAssistantMessage(fauxToolCall("event_tool", {}), { stopReason: "toolUse" }),
			fauxAssistantMessage("done"),
		]);
		await host.session.prompt("tool");
		const runner = host.session.extensionRunner;
		await runner.emit({ type: "session_info_changed", name: "named" });
		await runner.emit({ type: "session_before_switch", reason: "new" });
		await runner.emit({ type: "session_before_fork", entryId: "entry", position: "at" });
		const preparation = {
			firstKeptEntryId: "entry",
			messagesToSummarize: [],
			turnPrefixMessages: [],
			isSplitTurn: false,
			tokensBefore: 0,
			fileOps: { read: new Set<string>(), written: new Set<string>(), edited: new Set<string>() },
			settings: { enabled: true, reserveTokens: 1, keepRecentTokens: 1 },
		};
		await runner.emit({
			type: "session_before_compact",
			preparation,
			branchEntries: [],
			reason: "manual",
			willRetry: false,
			signal: new AbortController().signal,
		});
		await runner.emit({
			type: "session_compact",
			compactionEntry: {
				type: "compaction",
				id: "compact",
				parentId: null,
				timestamp: new Date(0).toISOString(),
				summary: "summary",
				firstKeptEntryId: "entry",
				tokensBefore: 0,
			},
			fromExtension: false,
			reason: "manual",
			willRetry: false,
		});
		await runner.emit({
			type: "session_compact_failed",
			reason: "manual",
			aborted: false,
			willRetry: false,
			fromExtension: false,
		});
		await runner.emit({
			type: "session_before_tree",
			preparation: {
				targetId: "entry",
				oldLeafId: null,
				commonAncestorId: null,
				entriesToSummarize: [],
				userWantsSummary: false,
			},
			signal: new AbortController().signal,
		});
		await runner.emit({ type: "session_tree", oldLeafId: null, newLeafId: null });
		await runner.emit({ type: "mcp_servers_change", servers: [] });
		await runner.emitCacheWarmingDecision({
			type: "cache_warming_decision",
			action: "stop",
			warmCost: 0,
			missCost: 0,
			continuationProbability: 0,
		});
		await runner.emitBeforeProviderHeaders({});
		await runner.emitBeforeProviderRequest({ messages: [] });
		await runner.emit({ type: "after_provider_response", status: 200, headers: {} });
		const model = host.faux.getModel();
		await runner.emit({
			type: "provider_stream_event",
			provider: model.provider,
			api: model.api,
			model: model.id,
			data: {},
		});
		await runner.emit({ type: "model_select", model, previousModel: undefined, source: "set" });
		await runner.emit({ type: "thinking_level_select", level: "off", previousLevel: "off" });
		await runner.emit({ type: "ui_prompt_start", reason: "ui_prompt", kind: "confirm" });
		await runner.emit({ type: "ui_prompt_end", reason: "ui_prompt", kind: "confirm" });
		await runner.emitUserBash({ type: "user_bash", command: "true", excludeFromContext: false, cwd: host.dir });
		await runner.emit({ type: "session_shutdown", reason: "new" });
		const seen = new Set(host.records.filter((r) => r.name === "observed").map((r) => r.data));
		expect(names.filter((name) => !seen.has(name))).toEqual([]);
		await runner.emit({ type: "session_start", reason: "new" });
	});
});
