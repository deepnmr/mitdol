// Tools of a layer that load on demand, and what a layer can read and change of the session it runs in.
// vitest: isolated (the host installs a process rejection listener and owns live host and folder registries)
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/compat";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createToolSearchExtension } from "../../src/extensions/tool-search/index.ts";
import type { LayerContext } from "../../src/layers/api-types.ts";
import { createLayerContext } from "../../src/layers/context.ts";
import { createFakeHost } from "./support/fake-host.ts";
import { hostSession } from "./support/host-session.ts";

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
	vi.restoreAllMocks();
	while (cleanups.length) await cleanups.pop()?.();
});

const parameters = "{ type: 'object', properties: {}, additionalProperties: false }";
const tool = (name: string, more = "") =>
	`{ name: '${name}', description: 'Does ${name}.', parameters: ${parameters}, ${more} execute: async () => ({ content: [{ type: 'text', text: 'ran ${name}' }] }) }`;

async function withTools(code: string, extensions = [createToolSearchExtension()]) {
	const host = await hostSession([{ name: "alpha", code: `export default api => { ${code} };` }], {}, {}, extensions);
	cleanups.push(host.close);
	/** Names of the tools each request to the model declared. */
	const declared: string[][] = [];
	const note = () => declared.push(host.session.getActiveToolNames());
	return { host, declared, note };
}

describe("deferred layer tools", () => {
	it("cost nothing until tool_search finds them, by words the model never sees", async () => {
		const { host, declared, note } = await withTools(
			`api.registerTool(${tool("plain")}); api.registerTool(${tool("rare", "exposure: 'deferred', searchText: 'zebra stripes',")});`,
		);
		const descriptions: string[] = [];
		host.faux.setResponses([
			(context) => {
				note();
				descriptions.push(JSON.stringify(context));
				return fauxAssistantMessage(fauxToolCall("tool_search", { query: "zebra" }), { stopReason: "toolUse" });
			},
			(context) => {
				note();
				descriptions.push(JSON.stringify(context));
				return fauxAssistantMessage(fauxToolCall("rare", {}), { stopReason: "toolUse" });
			},
			() => {
				note();
				return fauxAssistantMessage("done");
			},
		]);
		await host.session.prompt("go");
		expect(declared[0]).toEqual(expect.arrayContaining(["plain", "tool_search"]));
		expect(declared[0]).not.toContain("rare");
		expect(declared[1]).toContain("rare");
		expect(JSON.stringify(host.session.messages)).toContain("ran rare");
		expect(descriptions.join()).not.toContain("zebra stripes");
	});

	it("are offered directly where tool_search is missing", async () => {
		const { host } = await withTools(`api.registerTool(${tool("rare", "exposure: 'deferred',")});`, []);
		expect(host.session.getActiveToolNames()).toContain("rare");
	});

	it("leaves tool_search off when no layer tool is deferred", async () => {
		const { host } = await withTools(`api.registerTool(${tool("plain")});`);
		expect(host.session.getActiveToolNames()).not.toContain("tool_search");
	});

	it("offers tool_search for a tool registered later", async () => {
		const { host } = await withTools(
			`api.on('agent_start', () => { api.registerTool(${tool("late", "exposure: 'deferred',")}); });`,
		);
		await host.prompt();
		expect(host.session.getActiveToolNames()).toContain("tool_search");
		expect(host.session.getActiveToolNames()).not.toContain("late");
	});
});

describe("session control", () => {
	async function context(): Promise<{ ctx: LayerContext; fixture: Awaited<ReturnType<typeof createFakeHost>> }> {
		const fixture = await createFakeHost();
		cleanups.push(() => fixture.dispose());
		const engine = fixture.host.extensionContext();
		if (engine === undefined) throw new Error("Missing SDK context");
		const bridge = {
			pi: fixture.host.pi,
			guardSync: <T>(_layer: string, _where: string, callback: () => T): T | undefined => callback(),
		};
		return { ctx: createLayerContext(bridge, "alpha", engine), fixture };
	}

	it("reads and changes the name as one clean line", async () => {
		const { ctx, fixture } = await context();
		expect(ctx.session.name()).toBeUndefined();
		ctx.session.setName("  night\n shift ");
		expect(ctx.session.name()).toBe("night shift");
		expect(fixture.session.sessionManager.getSessionName()).toBe("night shift");
		expect(() => ctx.session.setName(" \n ")).toThrow(/empty/);
	});

	it("changes the thinking level only to one the model supports", async () => {
		const { ctx } = await context();
		const levels = ctx.session.thinking.list();
		expect(levels.length).toBeGreaterThan(0);
		for (const level of levels) {
			ctx.session.thinking.set(level);
			expect(ctx.session.thinking.current()).toBe(level);
		}
		const before = ctx.session.thinking.current();
		expect(() => ctx.session.thinking.set("nonsense" as "off")).toThrow(/does not support/);
		expect(ctx.session.thinking.current()).toBe(before);
	});

	it("has no draft without a terminal", async () => {
		const { ctx } = await context();
		expect(ctx.ui.editorText()).toBe("");
	});

	it("lists its own messages that wait, until they are taken or dropped", async () => {
		const { host } = await withTools(`
			api.registerTool({ name: 'probe', description: 'x', parameters: ${parameters}, execute: async (_args, ctx) => {
				ctx.session.sendMessage({ type: 'note', text: 'one', details: { id: 1 } }, { triggerTurn: true, deliverAs: 'steer' });
				ctx.session.sendMessage({ type: 'note', text: 'two', details: { id: 2 } }, { triggerTurn: true, deliverAs: 'followUp' });
				return { content: [{ type: 'text', text: 'queued ' + JSON.stringify(ctx.session.queued()) }] };
			} });
			api.registerRpc('queued', () => api.context().session.queued());
		`);
		const seen: string[] = [];
		host.faux.setResponses([
			fauxAssistantMessage(fauxToolCall("probe", {}), { stopReason: "toolUse" }),
			(request) => {
				seen.push(JSON.stringify(request.messages));
				return fauxAssistantMessage("first");
			},
			fauxAssistantMessage("second"),
		]);
		await host.session.prompt("go");
		expect(seen[0]).toContain(
			'queued [{\\"type\\":\\"note\\",\\"details\\":{\\"id\\":1}},{\\"type\\":\\"note\\",\\"details\\":{\\"id\\":2}}]',
		);
		expect(host.session.getQueuedMessages()).toEqual([]);
		// What an interruption drops is gone from the list too.
		void host.session.agent.followUp({
			role: "custom",
			customType: "layer:alpha:note",
			content: "x",
			display: true,
			details: {},
			timestamp: 0,
		});
		expect(host.session.getQueuedMessages()).toHaveLength(1);
		host.session.clearQueue();
		expect(host.session.getQueuedMessages()).toEqual([]);
	});
});
