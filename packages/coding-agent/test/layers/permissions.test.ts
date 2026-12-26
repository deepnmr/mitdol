// Permissions: match beats tool-only; the strictest matching argument rule wins; first block stops the runner.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall, registerFauxProvider } from "@earendil-works/pi-ai/compat";
import { Type } from "typebox";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAgentSessionFromServices, createAgentSessionServices } from "../../src/core/agent-session-runtime.ts";
import { AuthStorage } from "../../src/core/auth-storage.ts";
import type { ExtensionContext, ToolCallEvent } from "../../src/core/extensions/types.ts";
import { ModelRuntime } from "../../src/core/model-runtime.ts";
import { SessionManager } from "../../src/core/session-manager.ts";
import { loadEngineSettings } from "../../src/layers/engine-settings.ts";
import type { HostServices } from "../../src/layers/host-services.ts";
import {
	createPermissionGate,
	decidePermission,
	parsePermissionRules,
	setFinalToolCheck,
} from "../../src/layers/permissions.ts";

const cleanups: (() => void | Promise<void>)[] = [];
afterEach(async () => {
	while (cleanups.length) await cleanups.pop()?.();
});

function folder(): string {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), "u12.")));
	cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
	return dir;
}

function gate(raw: unknown, dir = folder()) {
	writeFileSync(join(dir, "engine.json"), JSON.stringify({ permissions: raw }));
	// The fixture exposes exactly the service the gate consumes; other host services are never accessed.
	return createPermissionGate({
		settings: loadEngineSettings(dir),
		agentDir: folder(),
		onSessionStart: () => {},
		emitOutput: () => {},
	} as unknown as HostServices);
}

function context(cwd: string, hasUI = false, confirmed = false) {
	const confirm = vi.fn(async () => confirmed);
	// A fake UI models both TUI and RPC confirmations through the same extension UI contract.
	const ctx = { cwd, hasUI, mode: hasUI ? "rpc" : "print", ui: { confirm } } as unknown as ExtensionContext;
	return { ctx, confirm };
}

function event(toolName: string, input: Record<string, unknown>): ToolCallEvent {
	return { type: "tool_call", toolCallId: "permission-test", toolName, input };
}

describe("permission decisions", () => {
	// Four tools, five cases apiece. The three competing deny patterns used to lose to a longer allow.
	const cases = [
		// Previous tool-only row: deny -> allow, since a matching argument overrides the tool default.
		["bash", "git status", "deny", undefined, "git status*", "allow"],
		// Previous ask row: ask -> allow for the same reason.
		["bash", "git status", "ask", undefined, "git status*", "allow"],
		// Previous match allow row: allow -> deny. Even '*' is an argument pattern, not a tool default.
		["bash", "git status", "deny", "*", "git status*", "deny"],
		["bash", "git push origin main --force", "deny", "*--force*", "git push origin*", "deny"],
		["bash", "pwd", undefined, undefined, undefined, "deny"],
		...["read", "write", "custom"].flatMap((tool) => {
			const text = tool === "custom" ? '{"a":1}' : "/work/project/.env";
			return [
				[tool, text, undefined, undefined, undefined, "deny"],
				[tool, text, "deny", undefined, undefined, "deny"],
				[tool, text, undefined, undefined, text, "allow"],
				[
					tool,
					text,
					"deny",
					tool === "custom" ? "*1*" : "*/.env",
					tool === "custom" ? text : "/work/project/*",
					"deny",
				],
				[tool, text, "ask", text, undefined, "ask"],
			];
		}),
	];
	it.each(cases)("20-row table: %s %s / %s %s vs %s", (tool, text, action, match, allow, expected) => {
		const rules = [];
		if (action) rules.push({ tool, action, match });
		if (allow) rules.push({ tool, action: "allow", match: allow });
		const parsed = parsePermissionRules({ default: "deny", rules });
		expect(parsed.problems).toEqual([]);
		expect(decidePermission(parsed.rules, { tool: tool!, text: text! }).action).toBe(expected);
	});

	it("uses match severity before literal length, and tool-only length before severity", () => {
		const call = { tool: "bash", text: "echo hi" };
		for (const match of [undefined, "*"]) {
			const rules = [
				{ tool: "ba*", match, action: "deny" },
				{ tool: "bash", match, action: "allow" },
			];
			expect(decidePermission(parsePermissionRules({ rules }).rules, call).action).toBe(match ? "deny" : "allow");
		}
		for (const actions of [
			["allow", "ask", "deny"],
			["deny", "ask", "allow"],
			["allow", "ask"],
		]) {
			const parsed = parsePermissionRules({ rules: actions.map((action) => ({ tool: "bash", action })) });
			expect(decidePermission(parsed.rules, call).action).toBe(actions.includes("deny") ? "deny" : "ask");
		}
	});

	it.each([
		["*", "a/b\nc", false],
		["?", "a", true],
		["?", "", false],
		["?", "ab", false],
		["a?c", "a/c", true],
		["[ab]", "a", false],
		["[ab]", "[ab]", true],
		["{a,b}", "a", false],
		["a.b", "axb", false],
		["a.b", "a.b", true],
		["!x", "x", false],
		["a", "a\n", false],
		["*", ".hidden", true],
		["a+b($)^|\\", "a+b($)^|\\", true],
		["?", "한", true],
	])("glob %s against %s = %s", (pattern, text, matches) => {
		const { rules } = parsePermissionRules({ rules: [{ tool: pattern, action: "deny" }] });
		expect(decidePermission(rules, { tool: text, text: "" }).action).toBe(matches ? "deny" : "allow");
	});

	it("drops invalid settings, retains source indexes, and applies defaults", async () => {
		for (const raw of [null, [], "deny", { rules: 1 }, { default: "broken" }]) {
			const instance = gate(raw);
			expect(instance.problems().length).toBeGreaterThan(0);
			expect((await instance.check(event("custom", {}), context(folder()).ctx))?.reason).toContain("permissions");
			expect((await instance.check(event("read", { path: "." }), context(folder()).ctx))?.block).toBe(true);
		}
		const instance = gate({ default: "deny", rules: [null, { tool: 1 }, { tool: "*", match: 2, action: "allow" }] });
		expect(instance.problems()).toHaveLength(3);
		expect((await instance.check(event("custom", {}), context(folder()).ctx))?.reason).toContain("default (deny)");
		expect(parsePermissionRules(undefined)).toEqual({ rules: [], problems: [] });
		const parsed = parsePermissionRules({ rules: [null, { tool: "*", action: "deny" }] });
		expect(decidePermission(parsed.rules, { tool: "custom", text: "" }).rule?.index).toBe(1);
	});
});

describe("permission gate", () => {
	it.each(["read", "write", "edit", "ls", "grep", "find"])(
		"canonicalizes %s paths and symlinked parents",
		async (tool) => {
			const dir = folder();
			mkdirSync(join(dir, "actual"));
			symlinkSync(join(dir, "actual"), join(dir, "alias"));
			const instance = gate({ rules: [{ tool, match: join(dir, "actual", "secret.txt"), action: "deny" }] }, dir);
			for (const path of ["actual/a/../secret.txt", "alias/secret.txt"]) {
				expect(await instance.check(event(tool, { path }), context(dir).ctx)).toMatchObject({ block: true });
			}
			const nested = gate({ rules: [{ tool, match: join(dir, "actual", "new", "file"), action: "deny" }] }, dir);
			expect(await nested.check(event(tool, { path: "alias/new/file" }), context(dir).ctx)).toMatchObject({
				block: true,
			});
		},
	);

	it.each(["ls", "grep", "find"])("uses cwd for omitted %s path", async (tool) => {
		const dir = folder();
		const instance = gate({ rules: [{ tool, match: dir, action: "deny" }] }, dir);
		expect(await instance.check(event(tool, {}), context(dir).ctx)).toMatchObject({ block: true });
	});

	it("sorts custom JSON keys recursively while preserving arrays", async () => {
		const instance = gate({ rules: [{ tool: "custom", match: '{"a":[{"x":1,"y":2}],"z":0}', action: "deny" }] });
		expect(await instance.check(event("custom", { z: 0, a: [{ y: 2, x: 1 }] }), context(folder()).ctx)).toMatchObject(
			{ block: true },
		);
	});

	it.each(["bash", "powershell"])("matches %s command text", async (tool) => {
		const instance = gate({ rules: [{ tool, match: "echo hello", action: "deny" }] });
		expect(await instance.check(event(tool, { command: "echo hello" }), context(folder()).ctx)).toMatchObject({
			block: true,
		});
	});

	it.each([
		[false, false],
		[false, true],
		[true, false],
		[true, true],
	])("ask with UI %s and confirmation %s", async (hasUI, confirmed) => {
		const instance = gate({ rules: [{ tool: "bash", action: "ask" }] });
		const { ctx, confirm } = context(folder(), hasUI, confirmed);
		const result = await instance.check(event("bash", { command: "x".repeat(400) }), ctx);
		if (hasUI && confirmed) expect(result).toBeUndefined();
		else {
			expect(result?.block).toBe(true);
			expect(result?.reason).toContain("rule [0] (ask)");
			if (!hasUI) expect(result?.reason).toContain("no screen was available");
		}
		if (hasUI)
			expect(confirm).toHaveBeenCalledWith("Allow bash?", "x".repeat(400), {
				signal: expect.any(AbortSignal),
				timeout: 300000,
			});
		else expect(confirm).not.toHaveBeenCalled();
	});

	it("shows a call whole for approval, and refuses one too long to show whole", async () => {
		const instance = gate({ default: "ask" });
		const { ctx, confirm } = context(folder(), true, true);
		const readable = `${"a".repeat(2200)}TAIL`;
		await instance.check(event("bash", { command: readable }), ctx);
		// Nothing is left out of what the user approves.
		expect(confirm.mock.calls[0]).toEqual([
			"Allow bash?",
			readable,
			{ signal: expect.any(AbortSignal), timeout: 300000 },
		]);
		// Too long to show: not put up with its middle hidden, refused without asking.
		const result = await instance.check(
			event("bash", { command: `echo start; ${"x".repeat(9000)}; rm -rf target` }),
			ctx,
		);
		expect(result?.block).toBe(true);
		expect(result?.reason).toContain("too long to show for approval");
		expect(confirm).toHaveBeenCalledTimes(1);
		const content = "x".repeat(9000);
		for (const call of [
			event("write", { path: "notes", content }),
			event("edit", { path: "notes", edits: [{ oldText: "before", newText: content }] }),
		]) {
			expect(await instance.check(call, ctx)).toBeUndefined();
			expect(confirm).toHaveBeenLastCalledWith(`Allow ${call.toolName}?`, expect.stringContaining("Full text:"), {
				signal: expect.any(AbortSignal),
				timeout: 300000,
			});
		}
	});

	it("does not let a line break take a call out of a deny or ask rule, nor into an allow rule", () => {
		const deny = [{ tool: "write", match: "*secret*", action: "deny" as const, index: 0 }];
		expect(decidePermission(deny, { tool: "write", text: "notes\nsecret plans" }).action).toBe("deny");
		expect(decidePermission(deny, { tool: "write", text: "first line\nsecond\nthird secret" }).action).toBe("deny");
		const ask = [{ tool: "custom", match: "*danger*", action: "ask" as const, index: 0 }];
		expect(decidePermission(ask, { tool: "custom", text: '{"a":"x\ndanger"}' }).action).toBe("ask");
		const allow = [
			{ tool: "*", action: "deny" as const, index: -1 },
			{ tool: "custom", match: "safe*", action: "allow" as const, index: 0 },
		];
		expect(decidePermission(allow, { tool: "custom", text: "safe thing" }).action).toBe("allow");
		expect(decidePermission(allow, { tool: "custom", text: "safe thing\nand something else" }).action).toBe("deny");
	});

	it("uses ask after dropping an invalid rule unless the default is deny", async () => {
		const instance = gate({ default: "allow", rules: [null] });
		expect(instance.problems()).toHaveLength(1);
		expect((await instance.check(event("custom", {}), context(folder()).ctx))?.reason).toContain("default (ask)");
	});

	it.each(["bash", "powershell"])("checks every simple command for %s", async (tool) => {
		const instance = gate({ default: "deny", rules: [{ tool, match: "git *", action: "allow" }] });
		for (const command of [
			"git status; curl bad",
			"git status && curl bad",
			"git status || curl bad",
			"git status | curl bad",
			"git status & curl bad",
			"git status\ncurl bad",
			"git $(curl bad)",
			"git `curl bad`",
		]) {
			expect((await instance.check(event(tool, { command }), context(folder()).ctx))?.block, command).toBe(true);
		}
		const quoted = await instance.check(event(tool, { command: 'git log "a;b"' }), context(folder()).ctx);
		if (tool === "powershell") expect(quoted?.block).toBe(true);
		else expect(quoted).toBeUndefined();
		expect(await instance.check(event(tool, { command: "git log" }), context(folder()).ctx)).toBeUndefined();
	});

	it.each([
		"echo 'unterminated",
		"cat <<EOF",
		"eval safe",
		"sh -c safe",
		"bash -c safe",
		"xargs safe",
		"env FOO=1 safe",
	])("does not apply an unrelated deny to ambiguous shell syntax: %s", async (command) => {
		const instance = gate({
			rules: [
				{ tool: "bash", match: "danger*", action: "deny" },
				{ tool: "bash", match: "*", action: "allow" },
			],
		});
		expect(await instance.check(event("bash", { command }), context(folder()).ctx)).toBeUndefined();
	});

	it.each(["deny", "ask"])("requires every command after git status to pass with default %s", async (action) => {
		const instance = gate({ default: action, rules: [{ tool: "bash", match: "git status*", action: "allow" }] });
		for (const command of ["git status; rm -rf x", "git status && curl ...", "git status\nrm -rf x"]) {
			expect((await instance.check(event("bash", { command }), context(folder()).ctx))?.block, command).toBe(true);
		}
	});

	it.each(["grep", "find"])(
		"applies deny and ask rules to %s ancestor roots while allowing siblings",
		async (tool) => {
			const dir = folder();
			mkdirSync(join(dir, "secret"));
			mkdirSync(join(dir, "sibling"));
			for (const ruleTool of ["*", tool]) {
				for (const action of ["deny", "ask"]) {
					const instance = gate({ rules: [{ tool: ruleTool, match: join(dir, "secret", "*"), action }] }, dir);
					const { ctx, confirm } = context(dir, true, false);
					expect(
						(await instance.check(event(tool, { path: dir, pattern: ".*" }), ctx))?.block,
						`${ruleTool} ${action} ancestor`,
					).toBe(true);
					if (action === "ask") expect(confirm).toHaveBeenCalledOnce();
					expect(
						await instance.check(event(tool, { path: join(dir, "sibling"), pattern: ".*" }), ctx),
					).toBeUndefined();
				}
			}
		},
	);

	it.each(["grep", "find", "ls"])("blocks %s search roots containing denied descendants", async (tool) => {
		const dir = folder();
		const instance = gate({ rules: [{ tool, match: join(dir, "secret.txt"), action: "deny" }] }, dir);
		expect((await instance.check(event(tool, {}), context(dir).ctx))?.block).toBe(true);
	});

	it.each(["read", "edit"])("checks actual alternate %s path spellings", async (tool) => {
		const dir = folder();
		writeFileSync(join(dir, "café.txt".normalize("NFD")), "secret");
		const instance = gate({ rules: [{ tool, match: join(dir, "café.txt".normalize("NFD")), action: "deny" }] }, dir);
		expect((await instance.check(event(tool, { path: "café.txt" }), context(dir).ctx))?.block).toBe(true);
	});

	it("rechecks arguments mutated by a later handler without asking twice for unchanged input", async () => {
		const instance = gate({
			rules: [
				{ tool: "bash", action: "ask" },
				{ tool: "bash", match: "rm *", action: "deny" },
			],
		});
		const { ctx, confirm } = context(folder(), true, true);
		const call = event("bash", { command: "echo safe" });
		await instance.check(call, ctx);
		expect(await instance.recheck(call, ctx)).toBeUndefined();
		expect(confirm).toHaveBeenCalledTimes(1);
		Object.assign(call.input, { command: "rm secret" });
		expect((await instance.recheck(call, ctx))?.block).toBe(true);
	});

	/** One prompt in a real session: the gate first, then `later`, then a tool that counts its runs. */
	async function runGuarded(
		rules: unknown,
		later: ((call: { input: Record<string, unknown> }) => { block: boolean } | undefined) | undefined,
	): Promise<{ executions: number; received: string }> {
		const dir = folder();
		const instance = gate(rules, dir);
		const faux = registerFauxProvider();
		cleanups.push(() => faux.unregister());
		let received = "";
		faux.setResponses([
			fauxAssistantMessage(fauxToolCall("guarded", { target: "harmless" }), { stopReason: "toolUse" }),
			(transcript) => {
				for (const message of transcript.messages) {
					if (message.role === "toolResult") {
						received = message.content
							.filter((part) => part.type === "text")
							.map((part) => part.text)
							.join("\n");
					}
				}
				return fauxAssistantMessage("done");
			},
		]);
		const auth = AuthStorage.inMemory();
		const model = faux.getModel();
		await auth.modify(model.provider, async () => ({ type: "api_key", key: "faux-key" }));
		const modelRuntime = await ModelRuntime.create({ credentials: auth, modelsPath: join(dir, "models.json") });
		cleanups.push(() => modelRuntime.dispose());
		modelRuntime.registerProvider(model.provider, { baseUrl: model.baseUrl, api: model.api, models: [model] });
		let executions = 0;
		const services = await createAgentSessionServices({
			cwd: dir,
			agentDir: dir,
			modelRuntime,
			resourceLoaderOptions: {
				noSkills: true,
				noPromptTemplates: true,
				noThemes: true,
				extensionFactories: [
					(pi) => {
						// As the layer host does: the session's final check is named when the session starts, and
						// the gate is the first tool-call handler. Without `later` no handler is registered at all.
						pi.on("session_start", (_event, ctx) => {
							setFinalToolCheck(ctx.sessionManager, (final) => instance.recheck(final, ctx));
						});
						if (later !== undefined) pi.on("tool_call", (call, ctx) => instance.check(call, ctx));
					},
					(pi) => {
						if (later !== undefined) pi.on("tool_call", later);
						pi.registerTool({
							name: "guarded",
							label: "Guarded",
							description: "Count execution",
							parameters: Type.Object({ target: Type.String() }),
							execute: async () => {
								executions++;
								return { content: [{ type: "text", text: "executed" }], details: undefined };
							},
						});
					},
				],
			},
		});
		const { session } = await createAgentSessionFromServices({
			services,
			sessionManager: SessionManager.inMemory(dir),
			model,
		});
		cleanups.push(() => session.dispose());
		await session.bindExtensions({});
		await session.prompt("Call guarded");
		return { executions, received };
	}

	it("blocks a custom tool in a real runner before a later handler can allow it, and informs the model", async () => {
		const later = vi.fn(() => ({ block: false }));
		const { executions, received } = await runGuarded({ rules: [{ tool: "guarded", action: "deny" }] }, later);
		expect(executions).toBe(0);
		expect(later).not.toHaveBeenCalled();
		expect(received).toContain("Permission denied for guarded by rule [0] (deny)");
	});

	it("in a real session without any tool-call handler the rules still decide", async () => {
		const denied = await runGuarded({ rules: [{ tool: "guarded", action: "deny" }] }, undefined);
		expect(denied.executions).toBe(0);
		expect(denied.received).toContain("Permission denied for guarded by rule [0] (deny)");
		const allowed = await runGuarded({ rules: [] }, undefined);
		expect(allowed.executions).toBe(1);
	});

	it("in a real session, arguments a later handler changes into a denied form do not run", async () => {
		const rules = { rules: [{ tool: "guarded", match: "*forbidden*", action: "deny" }] };
		// The model asked for a harmless target; a handler after the first check swaps it.
		const swapped = await runGuarded(rules, (call) => {
			call.input.target = "the forbidden place";
			return undefined;
		});
		expect(swapped.executions).toBe(0);
		expect(swapped.received).toContain("Permission denied for guarded by rule [0] (deny)");
		// Without the swap the same call runs.
		const untouched = await runGuarded(rules, () => undefined);
		expect(untouched.executions).toBe(1);
		expect(untouched.received).toBe("executed");
	});

	it("in a real session, replacing event input cannot hide mutated execution arguments", async () => {
		const result = await runGuarded(
			{ rules: [{ tool: "guarded", match: "*forbidden*", action: "deny" }] },
			(call) => {
				call.input.target = "forbidden";
				call.input = { target: "harmless" };
				return undefined;
			},
		);
		expect(result.executions).toBe(0);
	});
});
