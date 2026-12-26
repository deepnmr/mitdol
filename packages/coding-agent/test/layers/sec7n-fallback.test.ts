// Restarts on fallback models must end when every listed model has failed.
import { Agent } from "@earendil-works/pi-agent-core";
import { fauxAssistantMessage, registerFauxProvider, streamSimple } from "@earendil-works/pi-ai/compat";
import { afterEach, describe, expect, it } from "vitest";
import { AgentSession } from "../../src/core/agent-session.ts";
import { AuthStorage } from "../../src/core/auth-storage.ts";
import type { ExtensionContext } from "../../src/core/extensions/types.ts";
import { SessionManager } from "../../src/core/session-manager.ts";
import { SettingsManager } from "../../src/core/settings-manager.ts";
import { createFallbackFeature, type ModelFallbackRecord } from "../../src/layers/fallback.ts";
import type { HostServices } from "../../src/layers/host-services.ts";
import { createInMemoryModelRegistry, getModelRuntime } from "../model-runtime-test-utils.ts";
import { createTestResourceLoader } from "../utilities.ts";

const cleanups: (() => void)[] = [];
afterEach(() => {
	while (cleanups.length) cleanups.pop()!();
});

type Listed = { provider: string; id: string };
const physical: Listed = { provider: "sec7n-backup", id: "answer" };
const last: Listed = { provider: "sec7n-last", id: "answer" };
const virtual: Listed = { provider: "sec7n-router", id: "auto" };
const second: Listed = { provider: "sec7n-router", id: "second" };

/**
 * One prompt in which every request fails, or in which no key can be had. An eleventh switch is stopped here, as
 * nothing else would. Returns the entries switched to, the provider of every request, and the last message.
 */
async function exhaust(listed: Listed[], keyless: boolean, selected?: Listed) {
	const auth = AuthStorage.inMemory();
	const registry = await createInMemoryModelRegistry(auth);
	const runtime = getModelRuntime(registry);
	const models = ["sec7n-primary", "sec7n-backup", "sec7n-last"].map((id) => {
		const faux = registerFauxProvider({ provider: id, api: id, models: [{ id: "answer" }] });
		cleanups.push(faux.unregister);
		faux.setResponses(
			Array.from({ length: 50 }, () =>
				fauxAssistantMessage([], { stopReason: "error", errorMessage: "503 Service unavailable" }),
			),
		);
		return faux.getModel();
	});
	const [primary, backup] = models;
	for (const model of models) {
		const { provider, baseUrl, api } = model;
		const credential = { type: "api_key", key: "test-key" } as const;
		await auth.modify(provider, async () => credential);
		registry.registerProvider(provider, { api, baseUrl, apiKey: credential.key, models: [{ ...model }] });
	}
	// Both virtual models answer under the name of the same physical one.
	for (const entry of [virtual, second])
		runtime.registerVirtualModel({
			...entry,
			name: entry.id,
			route: () => ({ model: backup!, thinkingLevel: "off" }),
		});
	const requests: string[] = [];
	const manager = SessionManager.inMemory();
	const settings = SettingsManager.inMemory({ retry: { enabled: false }, compaction: { enabled: false } });
	const session = new AgentSession({
		agent: new Agent({
			initialState: { model: selected ? registry.find(selected.provider, selected.id)! : primary!, tools: [] },
			getApiKey: (provider) => {
				requests.push(provider);
				if (keyless) throw new Error(`No API key found for provider ${provider}`);
				return "test-key";
			},
			streamFn: streamSimple,
		}),
		sessionManager: manager,
		settingsManager: settings,
		cwd: process.cwd(),
		modelRuntime: runtime,
		resourceLoader: createTestResourceLoader(),
	});
	cleanups.push(() => session.dispose());
	const context = { sessionManager: manager, modelRegistry: registry } as unknown as ExtensionContext;
	const switched: Listed[] = [];
	const feature = createFallbackFeature({
		settings: { section: () => listed },
		pi: { appendEntry: () => {} },
		onSessionStart: (listener: (ctx: ExtensionContext) => void) => listener(context),
		onSessionShutdown: () => {},
		emitOutput: (record: ModelFallbackRecord) => {
			switched.push(record.to);
			if (switched.length > 10) throw new Error("fallback restarts are not bounded");
		},
	} as unknown as HostServices);
	cleanups.push(feature.dispose);
	await session.prompt("go").catch(() => undefined);
	return { switched, requests, message: session.messages.at(-1) };
}

async function switches(kind: "physical" | "virtual" | "keyless"): Promise<number> {
	return (await exhaust([kind === "virtual" ? virtual : physical], kind === "keyless")).switched.length;
}

it.each(["physical", "virtual", "keyless"] as const)("065-3 switches once to one listed %s model", async (kind) => {
	expect(await switches(kind)).toBe(1);
});

describe("065-3 a list of several failing entries", () => {
	it.each([
		["each provider answers with an error", false, "503 Service unavailable", "server_error"],
		["getApiKey throws", true, "No API key found for provider sec7n-last", "auth"],
	])("is tried once each when %s, and ends with the last error", async (_name, keyless, error, reason) => {
		const { switched, requests, message } = await exhaust([virtual, second, physical, last], keyless);
		expect(switched).toEqual([virtual, second, physical, last]);
		expect(requests).toEqual(["sec7n-primary", "sec7n-backup", "sec7n-backup", "sec7n-backup", "sec7n-last"]);
		const attempts = ["sec7n-primary/answer", "sec7n-router/auto", "sec7n-router/second"]
			.concat("sec7n-backup/answer", "sec7n-last/answer")
			.map((entry) => `${entry} (${reason})`)
			.join(" -> ");
		expect(message).toMatchObject({
			role: "assistant",
			stopReason: "error",
			errorMessage: `${error}\nFallback attempts: ${attempts}`,
		});
	});
	it("does not ask a selected virtual model again when it is listed too", async () => {
		const { switched, requests } = await exhaust([virtual, last], false, virtual);
		expect(switched).toEqual([last]);
		expect(requests).toEqual(["sec7n-backup", "sec7n-last"]);
	});
});
