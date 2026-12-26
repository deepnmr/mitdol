// A scripted provider whose reply function throws, and a fallback for a provider without a key.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Agent } from "@earendil-works/pi-agent-core";
import { type Api, type Model, normalizeContext } from "@earendil-works/pi-ai";
import { fauxAssistantMessage, registerFauxProvider, streamSimple } from "@earendil-works/pi-ai/compat";
import { afterEach, expect, it } from "vitest";
import setupTrialLayer from "../../../../examples/layers/trial-numaru/index.ts";
import { AgentSession } from "../../src/core/agent-session.ts";
import { AuthStorage } from "../../src/core/auth-storage.ts";
import type { ExtensionContext } from "../../src/core/extensions/types.ts";
import { SessionManager } from "../../src/core/session-manager.ts";
import { SettingsManager } from "../../src/core/settings-manager.ts";
import type { LayerProvider } from "../../src/layers/api-types.ts";
import { createFallbackFeature } from "../../src/layers/fallback.ts";
import type { HostServices } from "../../src/layers/host-services.ts";
import { toProviderConfig } from "../../src/layers/scripted-provider.ts";
import { createInMemoryModelRegistry, getModelRuntime } from "../model-runtime-test-utils.ts";
import { createTestResourceLoader } from "../utilities.ts";

const cleanups: (() => void)[] = [];
afterEach(() => {
	while (cleanups.length) cleanups.pop()!();
});

it("053-2 turns text the example layer cannot parse into a provider error, and answers the next request", async () => {
	let provider: LayerProvider | undefined;
	const api = new Proxy(
		{},
		{
			get: (_target, key) =>
				key === "registerProvider"
					? (_name: string, value: LayerProvider) => {
							provider = value;
						}
					: key === "settings"
						? { define: () => {} }
						: () => undefined,
		},
	);
	setupTrialLayer(api);
	const config = toProviderConfig(provider!);
	const model: Model<Api> = {
		id: "model-a",
		name: "model-a",
		provider: "trial",
		api: "openai-completions",
		baseUrl: "scripted://local",
		reasoning: false,
		input: ["text"],
		contextWindow: 100,
		maxTokens: 20,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	};
	const ask = (content: string) =>
		config.streamSimple!(model, normalizeContext({ messages: [{ role: "user", content, timestamp: 0 }] })).result();
	for (const input of ["{", "[1]", "null", "3", '"text"']) {
		const reply = await ask(`call tool x with ${input}`);
		expect(reply.stopReason, input).toBe("error");
		expect(reply.content.filter((block) => block.type === "toolCall")).toEqual([]);
	}
	expect(await ask("call tool x with {}")).toMatchObject({ stopReason: "toolUse" });
	expect(await ask("hello")).toMatchObject({ stopReason: "stop" });
});

it.each([
	["a listed model that works", ["listed"], "stop"],
	["an empty list", [], undefined],
])("065-1 without a key for the selected model uses only %s", async (_name, fallbacks, expected) => {
	const dir = mkdtempSync(join(tmpdir(), "sec7n-fallback-"));
	cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
	const names = ["selected", "listed", "unlisted"];
	const keyed = new Set(["listed", "unlisted"]);
	const auth = AuthStorage.inMemory();
	const registry = await createInMemoryModelRegistry(auth);
	const providers = new Map<string, ReturnType<typeof registerFauxProvider>>();
	for (const name of names) {
		const id = `sec7n-${name}`;
		const faux = registerFauxProvider({ provider: id, api: id, models: [{ id: "answer" }] });
		cleanups.push(faux.unregister);
		faux.setResponses([fauxAssistantMessage("answer")]);
		const model = faux.getModel();
		if (keyed.has(name)) await auth.modify(id, async () => ({ type: "api_key", key: "test-key" }));
		registry.registerProvider(id, { baseUrl: model.baseUrl, api: model.api, models: [{ ...model }] });
		providers.set(name, faux);
	}
	const manager = SessionManager.inMemory(dir);
	const settings = SettingsManager.create(dir, dir);
	settings.applyOverrides({ retry: { enabled: false }, compaction: { enabled: false } });
	const session = new AgentSession({
		agent: new Agent({
			initialState: { model: providers.get("selected")!.getModel(), tools: [] },
			getApiKey: (provider) => {
				if (!keyed.has(provider.replace("sec7n-", "")))
					throw new Error(`No API key found for provider "${provider}"`);
				return "test-key";
			},
			streamFn: streamSimple,
		}),
		sessionManager: manager,
		settingsManager: settings,
		cwd: dir,
		modelRuntime: getModelRuntime(registry),
		resourceLoader: createTestResourceLoader(),
	});
	cleanups.push(() => session.dispose());
	const context = { sessionManager: manager, modelRegistry: registry } as unknown as ExtensionContext;
	const feature = createFallbackFeature({
		settings: { section: () => fallbacks.map((name) => ({ provider: `sec7n-${name}`, id: "answer" })) },
		pi: { appendEntry: () => {} },
		onSessionStart: (listener: (ctx: ExtensionContext) => void) => listener(context),
		onSessionShutdown: () => {},
		emitOutput: () => {},
	} as unknown as HostServices);
	cleanups.push(feature.dispose);
	const refusal = await session.prompt("private text").then(
		() => undefined,
		(error: unknown) => String(error),
	);
	const calls = Object.fromEntries(names.map((name) => [name, providers.get(name)!.state.callCount]));
	expect(calls).toEqual({ selected: 0, listed: expected === "stop" ? 1 : 0, unlisted: 0 });
	if (expected === undefined) expect(refusal).toMatch(/No API key/);
	else {
		expect(refusal).toBeUndefined();
		expect(session.messages.at(-1)).toMatchObject({ role: "assistant", stopReason: expected });
	}
});
