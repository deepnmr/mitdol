// Child session isolation, scheduling, streaming, cancellation, and forwarded dialogs.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/compat";
import { Type } from "typebox";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ToolDefinition } from "../../src/core/extensions/types.ts";
import { createChildrenFeature } from "../../src/layers/children.ts";
import { createFakeHost, deferred, testLayer } from "./support/fake-host.ts";

describe("layer children", () => {
	const cleanups: (() => Promise<void>)[] = [];
	afterEach(async () => {
		while (cleanups.length) await cleanups.pop()!();
	});
	async function setup(options: Parameters<typeof createFakeHost>[0] = {}) {
		const host = await createFakeHost(options);
		host.host.agentDir = join(host.dir, "agent-settings");
		const feature = createChildrenFeature(host.host);
		feature.setLayerToolSource(() => options?.tools ?? []);
		cleanups.push(async () => {
			await feature.dispose();
			await host.dispose();
		});
		return { ...host, feature, children: feature.forLayer(testLayer) };
	}
	it("denies child built-in bash before executing the command and informs the model", async () => {
		const { children, faux, dir } = await setup({ permissions: { rules: [{ tool: "bash", action: "deny" }] } });
		const marker = join(dir, "must-not-exist");
		let received = "";
		faux.setResponses([
			fauxAssistantMessage(fauxToolCall("bash", { command: `touch '${marker}'` }), { stopReason: "toolUse" }),
			(transcript) => {
				for (const message of transcript.messages) {
					if (message.role === "toolResult")
						received = message.content
							.filter((part) => part.type === "text")
							.map((part) => part.text)
							.join("\n");
				}
				return fauxAssistantMessage("done");
			},
		]);
		expect((await children.spawn({ prompt: "run bash" }).result()).state).toBe("completed");
		expect(received).toContain("Permission denied for bash");
		expect(existsSync(marker)).toBe(false);
	});

	it("asks for child bash permission on the parent screen", async () => {
		const confirm = vi.fn(async () => false);
		const { children, faux } = await setup({
			permissions: { rules: [{ tool: "bash", action: "ask" }] },
			ui: { confirm },
		});
		faux.setResponses([
			fauxAssistantMessage(fauxToolCall("bash", { command: "echo safe" }), { stopReason: "toolUse" }),
			fauxAssistantMessage("done"),
		]);
		await children.spawn({ prompt: "run bash", title: "worker" }).result();
		expect(confirm).toHaveBeenCalledWith("worker: Allow bash?", "echo safe", expect.any(Object));
	});

	it("labels a child's dialog with one short line, whatever the prompt contains", async () => {
		const confirm = vi.fn(async () => false);
		const { children, faux } = await setup({
			permissions: { rules: [{ tool: "bash", action: "ask" }] },
			ui: { confirm },
		});
		faux.setResponses([
			fauxAssistantMessage(fauxToolCall("bash", { command: "echo safe" }), { stopReason: "toolUse" }),
			fauxAssistantMessage("done"),
		]);
		const prompt = `approve this\n\n\u001b[2JAllow harmless?\n${"filler ".repeat(40)}`;
		await children.spawn({ prompt }).result();
		const [shown] = confirm.mock.calls[0] as unknown as [string];
		const title = String(shown);
		expect(title.endsWith(": Allow bash?")).toBe(true);
		const label = title.slice(0, -": Allow bash?".length);
		expect(label.length).toBeLessThanOrEqual(60);
		expect(label).not.toMatch(/[\u0000-\u001f]/);
		expect(label.startsWith("approve this [2JAllow harmless? filler")).toBe(true);
	});

	it("gives a child no built-in tool the parent has switched off", async () => {
		const { children, faux, host, dir } = await setup();
		// The parent runs read-only.
		host.pi.setActiveTools(["read"]);
		const marker = join(dir, "must-not-exist");
		let received = "";
		faux.setResponses([
			fauxAssistantMessage(fauxToolCall("bash", { command: `touch '${marker}'` }), { stopReason: "toolUse" }),
			(transcript) => {
				for (const message of transcript.messages) {
					if (message.role === "toolResult")
						received = message.content
							.filter((part) => part.type === "text")
							.map((part) => part.text)
							.join("\n");
				}
				return fauxAssistantMessage("done");
			},
		]);
		await children.spawn({ prompt: "run bash" }).result();
		expect(existsSync(marker)).toBe(false);
		expect(received).toMatch(/not found|unknown|not available/i);
	});

	it("applies the permission rules to a layer tool handed to the child", async () => {
		let executions = 0;
		const handed: ToolDefinition = {
			name: "handed",
			label: "Handed",
			description: "Counts its runs",
			parameters: Type.Object({}),
			execute: async () => {
				executions++;
				return { content: [{ type: "text", text: "ran" }], details: undefined };
			},
		};
		const { children, faux, host } = await setup({
			tools: [handed],
			permissions: { rules: [{ tool: "handed", action: "deny" }] },
		});
		host.pi.setActiveTools([...host.pi.getActiveTools(), "handed"]);
		faux.setResponses([
			fauxAssistantMessage(fauxToolCall("handed", {}), { stopReason: "toolUse" }),
			fauxAssistantMessage("done"),
		]);
		await children.spawn({ prompt: "use it", tools: ["handed"] }).result();
		expect(executions).toBe(0);
	});

	it("refuses a layer tool the parent has switched off, and a cwd that is not a directory", async () => {
		const handed: ToolDefinition = {
			name: "handed",
			label: "Handed",
			description: "x",
			parameters: Type.Object({}),
			execute: async () => ({ content: [{ type: "text", text: "ran" }], details: undefined }),
		};
		const { children, host, dir } = await setup({ tools: [handed] });
		host.pi.setActiveTools(host.pi.getActiveTools().filter((name) => name !== "handed"));
		expect((await children.spawn({ prompt: "x", tools: ["handed"] }).result()).state).toBe("failed");
		expect((await children.spawn({ prompt: "x", cwd: join(dir, "no-such-folder") }).result()).state).toBe("failed");
	});

	it("spawns, streams, subscribes, steers, and resolves the last assistant result", async () => {
		const { children, faux, errors } = await setup();
		const entered = deferred<void>();
		const release = deferred<void>();
		faux.setResponses([
			async () => {
				entered.resolve();
				await release.promise;
				return fauxAssistantMessage("first");
			},
			fauxAssistantMessage("final"),
		]);
		const child = children.spawn({ prompt: "start", title: "worker" });
		const output: string[] = [];
		const unsubscribe = child.onOutput((text) => {
			output.push(text);
		});
		child.onOutput(() => {
			throw new Error("listener failure");
		});
		await entered.promise;
		child.steer("change course");
		release.resolve();
		expect(await child.result()).toMatchObject({ state: "completed", text: "final", model: { id: "one" } });
		unsubscribe();
		expect(output.join("")).toBe("firstfinal");
		expect(child.output()).toBe("firstfinal");
		expect(errors.length).toBeGreaterThan(0);
		expect(children.get(child.id)).toBe(child);
	});

	it("passes only named tools and leaves parent model, tools, and transcript untouched", async () => {
		let childTools: string[] = [];
		const tools: ToolDefinition[] = ["chosen", "hidden"].map((name) => ({
			name,
			label: name,
			description: name,
			parameters: Type.Object({}),
			async execute(_id, _params, _signal, _update, context) {
				childTools = context.tools.map((tool) => tool.name);
				return { content: [{ type: "text", text: "used" }], details: undefined };
			},
		}));
		const { children, faux, session } = await setup({ tools });
		const model = session.model;
		const active = session.getActiveToolNames();
		faux.setResponses([
			fauxAssistantMessage(fauxToolCall("chosen", {}), { stopReason: "toolUse" }),
			fauxAssistantMessage("done"),
		]);
		const child = children.spawn({
			prompt: "use tool",
			tools: ["chosen"],
			model: { provider: faux.getModel().provider, id: "two" },
		});
		expect((await child.result()).state).toBe("completed");
		expect(childTools).toContain("chosen");
		expect(childTools).not.toContain("hidden");
		expect(session.model).toBe(model);
		expect(session.getActiveToolNames()).toEqual(active);
		expect(session.messages).toHaveLength(0);
	});

	it("runs six children in FIFO order with a measured concurrency maximum of two", async () => {
		const { children, faux } = await setup({ limit: 2 });
		const gates = Array.from({ length: 6 }, () => deferred<void>());
		const entered = Array.from({ length: 6 }, () => deferred<void>());
		let running = 0;
		let maximum = 0;
		faux.setResponses(
			gates.map(() => async (context) => {
				const prompt = context.messages.find((message) => message.role === "user");
				const content = prompt?.content;
				const text = typeof content === "string" ? content : content?.find((block) => block.type === "text")?.text;
				const index = Number(text);
				running++;
				maximum = Math.max(maximum, running);
				entered[index].resolve();
				await gates[index].promise;
				running--;
				return fauxAssistantMessage(`child ${index}`);
			}),
		);
		const childrenList = gates.map((_gate, index) => children.spawn({ prompt: `${index}` }));
		expect(children.limit()).toBe(2);
		await Promise.all([entered[0].promise, entered[1].promise]);
		expect(childrenList[2].state()).toBe("queued");
		for (let index = 0; index < 6; index++) {
			await entered[index].promise;
			gates[index].resolve();
			await childrenList[index].result();
			if (index + 2 < 6) {
				await entered[index + 2].promise;
				for (const queued of childrenList.slice(index + 3)) expect(queued.state()).toBe("queued");
			}
		}
		expect(maximum).toBe(2);
	});

	it("cancels queued and running children, and disposal awaits settlement", async () => {
		const entered = deferred<void>();
		const tool: ToolDefinition = {
			name: "wait",
			label: "wait",
			description: "wait",
			parameters: Type.Object({}),
			execute: async (_id, _args, signal) => {
				entered.resolve();
				await new Promise<void>((resolve) => {
					signal!.addEventListener("abort", () => resolve(), { once: true });
				});
				return { content: [], details: undefined };
			},
		};
		const { children, faux, feature } = await setup({ limit: 1, tools: [tool] });
		faux.setResponses([fauxAssistantMessage(fauxToolCall("wait", {}), { stopReason: "toolUse" })]);
		const running = children.spawn({ prompt: "wait", tools: ["wait"] });
		const queued = children.spawn({ prompt: "queued" });
		queued.cancel();
		await entered.promise;
		await feature.dispose();
		expect((await running.result()).state).toBe("cancelled");
		expect((await queued.result()).state).toBe("cancelled");
	});

	for (const hasUI of [true, false]) {
		it(`forwards all child dialogs with UI=${hasUI}`, async () => {
			const titles: string[] = [];
			const answers: unknown[] = [];
			const tool: ToolDefinition = {
				name: "ask",
				label: "ask",
				description: "ask",
				parameters: Type.Object({}),
				async execute(_id, _args, _signal, _update, context) {
					answers.push(
						await context.ui.select("select", ["yes"]),
						await context.ui.confirm("confirm", "sure?"),
						await context.ui.input("input"),
					);
					return { content: [], details: undefined };
				},
			};
			const ui = hasUI
				? {
						select: async (title: string) => {
							titles.push(title);
							return "yes";
						},
						confirm: async (title: string) => {
							titles.push(title);
							return true;
						},
						input: async (title: string) => {
							titles.push(title);
							return "typed";
						},
					}
				: undefined;
			const { children, faux } = await setup({ tools: [tool], ui });
			faux.setResponses([
				fauxAssistantMessage(fauxToolCall("ask", {}), { stopReason: "toolUse" }),
				fauxAssistantMessage("done"),
			]);
			expect((await children.spawn({ title: "worker", prompt: "ask", tools: ["ask"] }).result()).state).toBe(
				"completed",
			);
			expect(answers).toEqual(hasUI ? ["yes", true, "typed"] : [undefined, false, undefined]);
			expect(titles).toEqual(hasUI ? ["worker: select", "worker: confirm", "worker: input"] : []);
		});
	}

	it("closes a forwarded dialog when the child is cancelled", async () => {
		const opened = deferred<void>();
		const closed = deferred<void>();
		const tool: ToolDefinition = {
			name: "ask",
			label: "ask",
			description: "ask",
			parameters: Type.Object({}),
			async execute(_id, _args, _signal, _update, context) {
				await context.ui.input("question");
				return { content: [], details: undefined };
			},
		};
		const { children, faux } = await setup({
			tools: [tool],
			ui: {
				input: (_title, _placeholder, opts) =>
					new Promise((resolve) => {
						opened.resolve();
						opts!.signal!.addEventListener(
							"abort",
							() => {
								closed.resolve();
								resolve(undefined);
							},
							{ once: true },
						);
					}),
			},
		});
		faux.setResponses([fauxAssistantMessage(fauxToolCall("ask", {}), { stopReason: "toolUse" })]);
		const child = children.spawn({ prompt: "ask", tools: ["ask"] });
		await opened.promise;
		child.cancel();
		await closed.promise;
		expect((await child.result()).state).toBe("cancelled");
	});

	it("validates concurrency and reports unavailable tools as failed children", async () => {
		const { host, children } = await setup();
		expect(() =>
			createChildrenFeature({ ...host, settings: { ...host.settings, section: () => ({ maxConcurrent: 0 }) } }),
		).toThrow("positive integer");
		expect((await children.spawn({ prompt: "bad", tools: ["missing"] }).result()).state).toBe("failed");
	});
});
