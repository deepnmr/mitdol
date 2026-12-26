// What a sub-session receives: the providers of its own model and of the fallback list, through a real session.
// vitest: isolated (the host owns live registries and process listeners)
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ModelRegistry } from "../../src/core/model-registry.ts";
import type { LayerChildOptions, LayerChildResult } from "../../src/layers/api-types.ts";
import { hostSession } from "./support/host-session.ts";

/**
 * Providers pa, pb, pc and pd. A prompt `fail` makes every one but pb answer 503; `run <tool> <json>` calls a tool.
 * The tools run inside a sub-session: one switches its model, one starts a sub-session of its own.
 */
const CODE = `export default api => {
	for (const provider of ["pa", "pb", "pc", "pd"])
		api.registerProvider(provider, {
			kind: "scripted",
			models: [{ id: "one" }],
			respond: (request) => {
				if (request.toolResults.length > 0) return { kind: "message", text: provider + " saw: " + request.lastText };
				if (request.lastText === "fail" && provider !== "pb")
					return { kind: "error", message: "service unavailable", status: 503 };
				const call = /^run (\\S+) (.*)$/.exec(request.lastText);
				if (call) return { kind: "message", toolCalls: [{ name: call[1], arguments: JSON.parse(call[2]) }] };
				return { kind: "message", text: provider + " answered" };
			},
		});
	const run = async (options) => {
		const result = await api.children.spawn(options).result();
		api.emit("result", result);
		return result;
	};
	const tool = (name, execute) => api.registerTool({
		name,
		description: name,
		parameters: { type: "object", properties: { provider: { type: "string" } }, required: ["provider"] },
		execute: async (args, context) => ({ content: [{ type: "text", text: await execute(args.provider, context) }] }),
	});
	tool("switch_model", async (provider, context) => {
		await context.session.model.set({ provider, id: "one" });
		return "switched";
	});
	tool("list_models", async (_provider, context) =>
		[...new Set(context.session.model.list().map((model) => model.provider))].sort().join(","));
	tool("start_child", async (provider, context) => (await run({ prompt: "fail", model: { provider, id: "one" }, cwd: context.session.cwd() })).text);
	api.registerCommand("child", { run: async (args) => void (await run(JSON.parse(args))) });
}`;

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
	while (cleanups.length) await cleanups.pop()?.();
});

async function setup(fallbackModels: { provider: string; id: string }[] = [{ provider: "pb", id: "one" }]) {
	const host = await hostSession([{ name: "families", code: CODE }], {
		fallbackModels,
		layers: { hookTimeoutMs: 10_000 },
	});
	cleanups.push(host.close);
	// The fixture's session folder is also its agent folder, where no sub-session may run.
	const cwd = mkdtempSync(join(tmpdir(), "sec7x-work-"));
	cleanups.push(() => rmSync(cwd, { recursive: true, force: true }));
	const keys = vi.spyOn(ModelRegistry.prototype, "getApiKeyForProvider");
	return {
		host,
		/** Providers whose keys were read for sub-sessions so far, in order. */
		handed: () => keys.mock.calls.map(([provider]) => provider),
		results: () =>
			host.records.filter((record) => record.name === "result").map((record) => record.data as LayerChildResult),
		child: (options: LayerChildOptions) => host.session.prompt(`/child ${JSON.stringify({ cwd, ...options })}`),
	};
}

describe("087-1 providers of a sub-session", () => {
	it("087-1 hands over the providers of the model and of the fallback list, and no other", async () => {
		const { child, handed, results } = await setup();
		await child({
			prompt: 'run list_models {"provider":""}',
			model: { provider: "pa", id: "one" },
			tools: ["list_models"],
		});
		expect(handed()).toEqual(["pa", "pb"]);
		expect(results()).toMatchObject([{ state: "completed", text: "pa saw: pa,pb" }]);
	});

	it("087-1 falls over inside the sub-session to a fallback model of another provider", async () => {
		const { host, child, results } = await setup();
		const parentModel = host.session.model;
		await child({ prompt: "fail", model: { provider: "pa", id: "one" } });
		expect(results()).toMatchObject([
			{ state: "completed", text: "pb answered", model: { provider: "pb", id: "one" } },
		]);
		expect(host.session.model).toBe(parentModel);
	});

	it("087-1 applies the same rule to a sub-session started from a sub-session", async () => {
		const { child, handed, results } = await setup();
		await child({
			prompt: 'run start_child {"provider":"pc"}',
			model: { provider: "pa", id: "one" },
			tools: ["start_child"],
		});
		expect(handed()).toEqual(["pa", "pb", "pc", "pb"]);
		expect(results()).toMatchObject([
			{ state: "completed", text: "pb answered", model: { provider: "pb" } },
			{ state: "completed", text: "pa saw: pb answered", model: { provider: "pa" } },
		]);
	});

	it("087-1 says that the provider was not handed over when a layer switches the sub-session to it", async () => {
		const { host, child, results } = await setup();
		const parentModel = host.session.model;
		await child({
			title: "worker",
			prompt: 'run switch_model {"provider":"pd"}',
			model: { provider: "pa", id: "one" },
			tools: ["switch_model"],
		});
		const [result] = results();
		expect(result).toMatchObject({ state: "completed", model: { provider: "pa" } });
		expect(result.text).toContain('provider "pd" was not handed to the sub-session "worker"');
		expect(result.text).toContain("pa, pb");
		expect(result.text).not.toMatch(/key|credential|login/i);
		expect(host.session.model).toBe(parentModel);
	});

	it("087-1 switches the sub-session itself, not its parent, to a provider it received", async () => {
		const { host, child, results } = await setup();
		const parentModel = host.session.model;
		await child({
			prompt: 'run switch_model {"provider":"pb"}',
			model: { provider: "pa", id: "one" },
			tools: ["switch_model"],
		});
		expect(results()).toMatchObject([{ state: "completed", text: "pb answered", model: { provider: "pb" } }]);
		expect(host.session.model).toBe(parentModel);
	});
});
