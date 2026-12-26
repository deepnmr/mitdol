// Real faux-provider session with a small feature-host adapter.
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxAssistantMessage, registerFauxProvider } from "@earendil-works/pi-ai/compat";
import {
	createAgentSessionFromServices,
	createAgentSessionRuntime,
	createAgentSessionServices,
} from "../../../src/core/agent-session-runtime.ts";
import { AuthStorage } from "../../../src/core/auth-storage.ts";
import type { ExtensionAPI, ExtensionContext } from "../../../src/core/extensions/types.ts";
import { ModelRuntime } from "../../../src/core/model-runtime.ts";
import { SessionManager } from "../../../src/core/session-manager.ts";
import type { LayerContext, LayerSelf } from "../../../src/layers/api-types.ts";
import { loadEngineSettings } from "../../../src/layers/engine-settings.ts";
import type { HostServices } from "../../../src/layers/host-services.ts";
import { Ledger } from "../../../src/layers/ledger.ts";

export const layer: LayerSelf = { name: "test-layer", version: "1.0.0", level: 1, dir: "/tmp", product: undefined };

/** A bounded event subscription with an immediate state check, never sleep synchronization. */
export function untilEvent<T>(
	events: EventEmitter,
	event: string,
	read: () => T | undefined,
	timeout = 3000,
): Promise<T> {
	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => {
			events.off(event, check);
			reject(new Error(`timeout waiting for ${event}`));
		}, timeout);
		function check() {
			const result = read();
			if (result !== undefined) {
				clearTimeout(timer);
				events.off(event, check);
				resolve(result);
			}
		}
		events.on(event, check);
		check();
	});
}

/** Creates a real session; feature messages go through its actual extension API. */
export async function createWakeHost() {
	const dir = mkdtempSync(join(tmpdir(), "u10-host."));
	const faux = registerFauxProvider();
	faux.setResponses(Array.from({ length: 100 }, () => fauxAssistantMessage("answer")));
	const auth = AuthStorage.inMemory();
	const model = faux.getModel();
	await auth.modify(model.provider, async () => ({ type: "api_key", key: "faux" }));
	const modelRuntime = await ModelRuntime.create({ credentials: auth, modelsPath: join(dir, "models.json") });
	modelRuntime.registerProvider(model.provider, { baseUrl: model.baseUrl, api: model.api, models: [{ ...model }] });
	let pi: ExtensionAPI;
	let context: ExtensionContext;
	const runtime = await createAgentSessionRuntime(
		async ({ cwd, sessionManager }) => {
			const services = await createAgentSessionServices({
				cwd,
				agentDir: dir,
				modelRuntime,
				resourceLoaderOptions: {
					noSkills: true,
					noThemes: true,
					noPromptTemplates: true,
					extensionFactories: [
						(api) => {
							pi = api;
							api.on("session_start", (_event, ctx) => {
								context = ctx;
							});
						},
					],
				},
			});
			return {
				...(await createAgentSessionFromServices({ services, sessionManager, model })),
				services,
				diagnostics: services.diagnostics,
			};
		},
		{ cwd: dir, agentDir: dir, sessionManager: SessionManager.create(dir) },
	);
	await runtime.session.bindExtensions({});
	const events = new EventEmitter();
	const messages: { customType: string; content: unknown; details?: unknown }[] = [];
	let turns = 0;
	runtime.session.subscribe((event) => {
		if (event.type === "agent_start") turns++;
		if (event.type === "message_start" && event.message.role === "custom") messages.push(event.message);
		events.emit("state");
	});
	const ledgerFile = {
		file: join(dir, "ledger.jsonl"),
		id: runtime.session.sessionId,
		session: runtime.session.sessionFile!,
	};
	let ledger = new Ledger(ledgerFile);
	const errors: unknown[] = [];
	const host: HostServices = {
		pi: pi!,
		agentDir: dir,
		settings: loadEngineSettings(dir),
		isMounted: () => true,
		layerToolCall: async () => undefined,
		ledger: () => ledger,
		extensionContext: () => context!,
		layerContext: () =>
			({
				mode: "json",
				cwd: dir,
				signal: undefined,
				session: { id: () => runtime.session.sessionId },
			}) as LayerContext,
		report: (_layer, _code, _where, error) => {
			errors.push(error);
		},
		async call(_layer, _where, callback) {
			try {
				return await callback();
			} catch (error) {
				errors.push(error);
				return undefined;
			}
		},
		onSessionStart: () => {},
		onSessionShutdown: () => {},
		emitOutput: () => {},
	};
	return {
		host,
		dir,
		runtime,
		faux,
		events,
		messages,
		errors,
		get turns() {
			return turns;
		},
		reloadLedger() {
			ledger = new Ledger(ledgerFile);
		},
		async dispose() {
			await runtime.dispose();
			faux.unregister();
			rmSync(dir, { recursive: true, force: true });
		},
	};
}
