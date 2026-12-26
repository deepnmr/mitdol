// Discovery sources, saved messages, scripted requests and hook time-outs, each through a real session.
// vitest: isolated (the host owns live registries and process listeners)
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, relative } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BRAND } from "../../src/brand.generated.ts";
import type { ToolCallEvent } from "../../src/core/extensions/types.ts";
import { liveLayerStatuses } from "../../src/layers/host.ts";
import { registerSecret } from "../../src/layers/secrets.ts";
import { hostSession } from "./support/host-session.ts";

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
	while (cleanups.length) await cleanups.pop()?.();
});

/** A layer folder outside the session's own folder; its setup emits `mounted`. */
function layerFolder(name: string, manifest: Record<string, unknown> = {}): string {
	const folder = realpathSync(mkdtempSync(join(tmpdir(), "sec7x-layer-")));
	cleanups.push(() => rmSync(folder, { recursive: true, force: true }));
	writeFileSync(
		join(folder, "layer.json"),
		JSON.stringify({ name, version: "1.0.0", level: 1, engine: "^1.0.0", main: "index.mjs", ...manifest }),
	);
	writeFileSync(join(folder, "index.mjs"), 'export default api => { api.emit("mounted", api.layer.dir); };');
	return folder;
}

describe("100-1 launcher layer paths", () => {
	it("100-1 refuses a relative launcher entry and still mounts an absolute one", async () => {
		const planted = layerFolder("planted");
		const wanted = layerFolder("wanted");
		const entry = relative(process.cwd(), planted);
		vi.stubEnv("PI_PRODUCT_LAYERS", [entry, wanted].join(delimiter));
		const host = await hostSession([]);
		cleanups.push(host.close);
		const mounted = host.records.filter((record) => record.name === "mounted").map((record) => record.data);
		expect(mounted).toEqual([wanted]);
		const refused = liveLayerStatuses().find((status) => status.source === entry);
		expect(refused).toMatchObject({ state: "refused", code: "LAYER_MANIFEST_INVALID" });
		expect(JSON.stringify(refused?.diagnostics)).toContain(`${BRAND.envPrefix}_PRODUCT_LAYERS`);
	});
});

describe("100-2 unreadable layers folder", () => {
	it("100-2 mounts settings layers when the installed layers folder is a regular file", async () => {
		const host = await hostSession([
			{ name: "healthy", code: 'export default api => { api.emit("mounted", api.layer.name); };' },
		]);
		cleanups.push(host.close);
		const installed = join(host.dir, "layers");
		writeFileSync(installed, "not a folder");
		host.records.length = 0;
		await host.session.reload();
		expect(host.records).toContainEqual(
			expect.objectContaining({ type: "layer_event", layer: "healthy", name: "mounted" }),
		);
		expect(host.records).toContainEqual(
			expect.objectContaining({
				type: "layer_diagnostic",
				layer: `refused:${installed}`,
				code: "LAYER_MANIFEST_INVALID",
			}),
		);
	});
});

describe("169-1 incompatible copy of a mounted layer", () => {
	it("169-1 names the mounted folder and the one passed over", async () => {
		const old = layerFolder("shared", { engine: "^99" });
		const current = layerFolder("shared");
		vi.stubEnv("PI_PRODUCT_LAYERS", current);
		const host = await hostSession([], { layers: { paths: [old], trusted: [old] } });
		cleanups.push(host.close);
		expect(host.records.filter((record) => record.name === "mounted").map((record) => record.data)).toEqual([
			current,
		]);
		const passedOver = liveLayerStatuses().find((status) => status.source === old);
		expect(passedOver).toMatchObject({ state: "refused", code: "LAYER_ENGINE_API_MISMATCH" });
		const text = JSON.stringify(passedOver?.diagnostics);
		expect(text).toContain(old);
		expect(text).toContain(current);
	});
});

describe("097-2 saved messages", () => {
	it("097-2 gives a layer the valid messages beside entries with broken content", async () => {
		const host = await hostSession([
			{
				name: "reader",
				code: `export default api => {
					api.registerCommand("read-messages", {
						description: "reads",
						run: (_args, context) => api.emit("messages", context.session.messages().map(m => [m.role, m.text])),
					});
				}`,
			},
		]);
		cleanups.push(host.close);
		const manager = host.session.sessionManager;
		const append = (message: unknown) =>
			manager.appendMessage(message as Parameters<typeof manager.appendMessage>[0]);
		for (const content of [null, { text: "x" }, 7]) append({ role: "user", content, timestamp: 1 });
		append({
			role: "user",
			content: [null, { type: "text", text: 5 }, { type: "text", text: "kept" }],
			timestamp: 1,
		});
		append(null);
		append({ role: "user", content: "plain", timestamp: 1 });
		await host.session.prompt("/read-messages");
		expect(host.records.find((record) => record.name === "messages")?.data).toEqual([
			["user", ""],
			["user", ""],
			["user", ""],
			["user", "kept"],
			["user", "plain"],
		]);
	});
});

describe("172-1 scripted requests", () => {
	it("172-1 masks a known secret of the user message in lastText and keeps the transcript", async () => {
		const secret = "sec7x-fixture-value-172";
		registerSecret(secret);
		const host = await hostSession([
			{
				name: "scripted",
				code: `export default api => {
					api.registerProvider("sec7x", {
						kind: "scripted",
						models: [{ id: "one" }],
						respond: (request) => ({ kind: "message", text: "seen " + request.lastText }),
					});
				}`,
			},
		]);
		cleanups.push(host.close);
		const model = host.session.modelRuntime.getModel("sec7x", "one");
		if (!model) throw new Error("the scripted model is missing");
		await host.session.setModel(model);
		await host.session.prompt(`use ${secret} now`);
		expect(host.session.getLastAssistantText()).toBe("seen use [redacted] now");
		expect(JSON.stringify(host.session.messages.find((message) => message.role === "user"))).toContain(secret);
	});
});

describe("018-1 hook time-outs", () => {
	it("018-1 blocks a call whose hook never settles without counting it towards quarantine", async () => {
		const host = await hostSession(
			[{ name: "slow", code: 'export default api => { api.on("tool_call", () => new Promise(() => {})); }' }],
			{ layers: { hookTimeoutMs: 20, quarantineAfter: 1 } },
		);
		cleanups.push(host.close);
		const event = {
			type: "tool_call",
			toolCallId: "x",
			toolName: "bash",
			input: { command: "echo x" },
		} as ToolCallEvent;
		for (let index = 0; index < 2; index++)
			expect(await host.session.extensionRunner.emitToolCall(event)).toMatchObject({ block: true });
		expect(host.records.some((record) => record.code === "LAYER_HANDLER_TIMEOUT")).toBe(true);
		expect(host.records.some((record) => record.code === "LAYER_QUARANTINED")).toBe(false);
		expect(liveLayerStatuses().find((status) => status.source === host.paths[0])?.state).toBe("mounted");
	});
});
