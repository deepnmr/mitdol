// A layer feature host backed by an actual SDK session and the offline faux provider.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxAssistantMessage, registerFauxProvider } from "@earendil-works/pi-ai/compat";
import type { AgentSessionEvent } from "../../../src/core/agent-session.ts";
import { AuthStorage } from "../../../src/core/auth-storage.ts";
import type {
	ExtensionAPI,
	ExtensionContext,
	ExtensionUIContext,
	ToolDefinition,
} from "../../../src/core/extensions/types.ts";
import { ModelRuntime } from "../../../src/core/model-runtime.ts";
import { DefaultResourceLoader } from "../../../src/core/resource-loader.ts";
import { createAgentSession } from "../../../src/core/sdk.ts";
import { SessionManager } from "../../../src/core/session-manager.ts";
import { SettingsManager } from "../../../src/core/settings-manager.ts";
import type { LayerSelf } from "../../../src/layers/api-types.ts";
import { loadEngineSettings } from "../../../src/layers/engine-settings.ts";
import type { HostServices } from "../../../src/layers/host-services.ts";
import { Ledger } from "../../../src/layers/ledger.ts";

export const testLayer: LayerSelf = { name: "test", version: "1.0.0", level: 1, dir: "/test", product: undefined };

export function deferred<T>() {
	let resolve!: (value: T | PromiseLike<T>) => void;
	const promise = new Promise<T>((done) => {
		resolve = done;
	});
	return { promise, resolve };
}

export async function createFakeHost(
	options: {
		limit?: number;
		tools?: ToolDefinition[];
		ui?: Partial<ExtensionUIContext>;
		ledger?: Ledger;
		permissions?: unknown;
	} = {},
) {
	const dir = mkdtempSync(join(tmpdir(), "children-jobs."));
	const faux = registerFauxProvider({
		provider: `faux-${dir.split(".").at(-1)}`,
		models: [{ id: "one" }, { id: "two" }],
		tokensPerSecond: 0,
	});
	faux.setResponses(Array.from({ length: 30 }, () => fauxAssistantMessage("answer")));
	const credentials = AuthStorage.inMemory();
	await credentials.modify(faux.getModel().provider, async () => ({ type: "api_key", key: "faux" }));
	const runtime = await ModelRuntime.create({ credentials, modelsPath: join(dir, "models.json") });
	const model = faux.getModel();
	runtime.registerProvider(model.provider, {
		api: model.api,
		baseUrl: model.baseUrl,
		models: faux.models.map((entry) => ({ ...entry })),
	});
	let pi!: ExtensionAPI;
	let context!: ExtensionContext;
	const settingsManager = SettingsManager.inMemory({ retry: { enabled: false }, compaction: { enabled: false } });
	const loader = new DefaultResourceLoader({
		cwd: dir,
		agentDir: dir,
		settingsManager,
		noExtensions: true,
		noSkills: true,
		noPromptTemplates: true,
		noThemes: true,
		noContextFiles: true,
		extensionFactories: [
			(api) => {
				pi = api;
				api.on("session_start", (_event, ctx) => {
					context = ctx;
				});
			},
		],
	});
	await loader.reload();
	const { session } = await createAgentSession({
		cwd: dir,
		agentDir: dir,
		model,
		modelRuntime: runtime,
		settingsManager,
		resourceLoader: loader,
		sessionManager: SessionManager.inMemory(dir),
		customTools: options.tools,
	});
	// The session supplies the complete default UI; override only the dialog methods under test.
	await session.bindExtensions({ mode: options.ui ? "rpc" : "print" });
	if (options.ui) {
		await session.bindExtensions({ mode: "rpc", uiContext: { ...context.ui, ...options.ui } });
	}
	const errors: unknown[] = [];
	const ledger = options.ledger ?? new Ledger(undefined);
	const baseSettings = loadEngineSettings(dir);
	const host: HostServices = {
		pi,
		agentDir: dir,
		settings: {
			...baseSettings,
			section: (name) =>
				name === "permissions"
					? options.permissions
					: name === "children" && options.limit !== undefined
						? { maxConcurrent: options.limit }
						: undefined,
		},
		isMounted: () => true,
		layerToolCall: async () => undefined,
		ledger: () => ledger,
		extensionContext: () => context,
		layerContext: () => {
			throw new Error("The feature must not access the layer context");
		},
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
		onSessionStart: (listener) => {
			void listener(context);
		},
		onSessionShutdown: () => {},
		emitOutput: () => {},
	};
	function eventWhen(predicate: (event: AgentSessionEvent) => boolean): Promise<AgentSessionEvent> {
		return new Promise((resolve, reject) => {
			const timeout = setTimeout(() => {
				unsubscribe();
				reject(new Error("Session event timed out"));
			}, 5000);
			const unsubscribe = session.subscribe((event) => {
				if (!predicate(event)) return;
				clearTimeout(timeout);
				unsubscribe();
				resolve(event);
			});
		});
	}
	return {
		host,
		session,
		faux,
		errors,
		dir,
		ledger,
		eventWhen,
		async dispose() {
			await session.abort();
			session.dispose();
			await runtime.dispose();
			faux.unregister();
			rmSync(dir, { recursive: true, force: true });
		},
	};
}
