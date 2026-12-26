// Exercise the complete layer context through the SDK-backed host.
import { fauxAssistantMessage } from "@earendil-works/pi-ai/compat";
import { describe, expect, it, vi } from "vitest";
import { type ContextHost, createLayerContext } from "../../src/layers/context.ts";
import { createFakeHost } from "./support/fake-host.ts";

describe("session context", () => {
	it("exposes session identity, messages, records, tools, model and lifecycle methods", async () => {
		const fixture = await createFakeHost();
		try {
			const { host, session } = fixture;
			const engineContext = host.extensionContext();
			if (engineContext === undefined) throw new Error("Missing SDK context");
			const bridge: ContextHost = { pi: host.pi, guardSync: (_layer, _where, callback) => callback() };
			const ctx = createLayerContext(bridge, "alpha", engineContext);
			expect(ctx.mode).toBe("print");
			expect(ctx.cwd).toBe(fixture.dir);
			expect(ctx.signal).toBe(engineContext.signal);
			expect(ctx.session.id()).toBe(session.sessionManager.getSessionId());
			expect(ctx.session.file()).toBeUndefined();
			expect(ctx.session.cwd()).toBe(fixture.dir);
			expect(ctx.session.isIdle()).toBe(true);
			expect(ctx.session.messages()).toEqual([]);
			ctx.session.entries.append("note", { count: 1 });
			host.pi.appendEntry("layer:other:note", "hidden");
			ctx.session.entries.append("other", 2);
			expect(ctx.session.entries.list().map((entry) => entry.type)).toEqual(["note", "other"]);
			expect(ctx.session.entries.list("note")).toEqual([
				expect.objectContaining({ type: "note", data: { count: 1 } }),
			]);
			const tools = ctx.session.activeTools();
			ctx.session.setActiveTools([]);
			expect(ctx.session.activeTools()).toEqual([]);
			ctx.session.setActiveTools(tools);
			expect(ctx.session.activeTools()).toEqual(tools);
			const current = ctx.session.model.current();
			expect(current).toEqual({ provider: fixture.faux.getModel().provider, id: "one" });
			expect(ctx.session.model.list()).toContainEqual(current);
			await ctx.session.model.set({ provider: fixture.faux.getModel().provider, id: "two" });
			await expect(ctx.session.model.set({ provider: "absent", id: "none" })).rejects.toMatchObject({
				code: "LAYER_MODEL_NOT_FOUND",
			});
			const setModel = vi.spyOn(host.pi, "setModel").mockResolvedValue(false);
			await expect(ctx.session.model.set({ provider: fixture.faux.getModel().provider, id: "one" })).rejects.toThrow(
				/credentials/,
			);
			setModel.mockRestore();
			const noModel = createLayerContext(bridge, "alpha", { ...engineContext, model: undefined });
			expect(noModel.session.model.current()).toBeUndefined();
			const abort = vi.spyOn(engineContext, "abort").mockImplementation(() => {});
			const compact = vi.spyOn(engineContext, "compact").mockImplementation(() => {});
			ctx.session.abort();
			ctx.session.compact();
			expect(abort).toHaveBeenCalledOnce();
			expect(compact).toHaveBeenCalledOnce();
			const sendUser = vi.spyOn(host.pi, "sendUserMessage").mockImplementation(() => {});
			ctx.session.sendUserMessage("hello", { deliverAs: "followUp" });
			expect(sendUser).toHaveBeenCalledWith("hello", { deliverAs: "followUp" });
			const send = vi.spyOn(host.pi, "sendMessage").mockImplementation(() => {});
			ctx.session.sendMessage({ type: "note", text: "hello" });
			ctx.session.sendMessage(
				{ type: "quiet", text: "hidden", display: false, details: 42 },
				{ triggerTurn: false },
			);
			expect(send.mock.calls).toEqual([
				[{ customType: "layer:alpha:note", content: "hello", display: true, details: undefined }, undefined],
				[
					{ customType: "layer:alpha:quiet", content: "hidden", display: false, details: 42 },
					{ triggerTurn: false },
				],
			]);
			session.sessionManager.appendMessage({ role: "system", content: "not shown", timestamp: 0 });
			session.sessionManager.appendMessage({ role: "user", content: "plain", timestamp: 0 });
			session.sessionManager.appendMessage({
				role: "user",
				content: [
					{ type: "image", data: "", mimeType: "image/png" },
					{ type: "text", text: "parts" },
				],
				timestamp: 0,
			});
			session.sessionManager.appendMessage(fauxAssistantMessage("answer"));
			session.sessionManager.appendMessage({
				role: "toolResult",
				toolCallId: "tool",
				toolName: "echo",
				content: [{ type: "text", text: "result" }],
				isError: false,
				timestamp: 0,
			});
			session.sessionManager.appendCustomMessageEntry("custom", "string", true);
			session.sessionManager.appendCustomMessageEntry("custom", [{ type: "text", text: "custom parts" }], true);
			expect(ctx.session.messages().map(({ role, text }) => ({ role, text }))).toEqual([
				{ role: "user", text: "plain" },
				{ role: "user", text: "parts" },
				{ role: "assistant", text: "answer" },
				{ role: "toolResult", text: "result" },
				{ role: "custom", text: "string" },
				{ role: "custom", text: "custom parts" },
			]);
		} finally {
			vi.restoreAllMocks();
			await fixture.dispose();
		}
	});
});

describe("context screen", () => {
	it("returns headless defaults and forwards screen notifications and widgets", async () => {
		const fixture = await createFakeHost();
		try {
			const context = fixture.host.extensionContext();
			if (context === undefined) throw new Error("Missing SDK context");
			const ctx = createLayerContext(
				{ pi: fixture.host.pi, guardSync: (_layer, _where, callback) => callback() },
				"alpha",
				context,
			);
			expect(ctx.ui.hasUI).toBe(false);
			await expect(ctx.ui.select("pick", ["a"])).resolves.toBeUndefined();
			await expect(ctx.ui.confirm("confirm", "message")).resolves.toBe(false);
			await expect(ctx.ui.input("input", "placeholder")).resolves.toBeUndefined();
			const notify = vi.spyOn(context.ui, "notify");
			const title = vi.spyOn(context.ui, "setTitle");
			const widget = vi.spyOn(context.ui, "setWidget");
			ctx.ui.notify("notice", "warning");
			ctx.ui.setTitle("title");
			ctx.ui.setWidget("clear", undefined);
			expect(notify).toHaveBeenCalledWith("notice", "warning");
			expect(title).toHaveBeenCalledWith("title");
			expect(widget).toHaveBeenCalledWith("alpha:clear", undefined);
		} finally {
			vi.restoreAllMocks();
			await fixture.dispose();
		}
	});
});
