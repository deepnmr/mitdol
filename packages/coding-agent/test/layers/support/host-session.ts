// Real sessions with on-disk layers, isolated credentials, and captured public output.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxAssistantMessage, registerFauxProvider } from "@earendil-works/pi-ai/compat";
import { vi } from "vitest";
import { ENV_AGENT_DIR } from "../../../src/config.ts";
import type { ExtensionBindings } from "../../../src/core/agent-session.ts";
import { createAgentSessionFromServices, createAgentSessionServices } from "../../../src/core/agent-session-runtime.ts";
import { AuthStorage } from "../../../src/core/auth-storage.ts";
import type { ExtensionError, ExtensionFactory } from "../../../src/core/extensions/types.ts";
import { ModelRuntime } from "../../../src/core/model-runtime.ts";
import { SessionManager } from "../../../src/core/session-manager.ts";
import { createLayersExtension } from "../../../src/layers/host.ts";
import type { LayerOutputRecord } from "../../../src/layers/host-services.ts";
import { subscribeLayerOutput } from "../../../src/layers/output.ts";

export interface HostLayerFixture {
	name: string;
	code: string;
	manifest?: Record<string, unknown>;
	untrusted?: boolean;
}

export async function hostSession(
	layers: HostLayerFixture[],
	settings: Record<string, unknown> = {},
	bindings: ExtensionBindings = {},
	extensions: ExtensionFactory[] = [],
) {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), "layer-host-")));
	vi.stubEnv(ENV_AGENT_DIR, dir);
	const paths = layers.map((layer, index) => {
		const path = join(dir, `fixture-${index}`);
		mkdirSync(path);
		writeFileSync(
			join(path, "layer.json"),
			JSON.stringify({
				name: layer.name,
				version: "1.0.0",
				level: 1,
				engine: "^1.0.0",
				main: "index.mjs",
				...layer.manifest,
			}),
		);
		writeFileSync(join(path, "index.mjs"), layer.code);
		return path;
	});
	writeFileSync(
		join(dir, "engine.json"),
		JSON.stringify({
			...settings,
			layers: {
				hookTimeoutMs: 200,
				paths,
				trusted: paths.filter((_, index) => !layers[index].untrusted),
				...(settings.layers as Record<string, unknown>),
			},
		}),
	);
	const records: LayerOutputRecord[] = [];
	const unsubscribe = subscribeLayerOutput((record) => records.push(record));
	const faux = registerFauxProvider();
	const auth = AuthStorage.inMemory();
	const model = faux.getModel();
	await auth.modify(model.provider, async () => ({ type: "api_key", key: "faux-key" }));
	const modelRuntime = await ModelRuntime.create({ credentials: auth, modelsPath: join(dir, "models.json") });
	modelRuntime.registerProvider(model.provider, { baseUrl: model.baseUrl, api: model.api, models: [model] });
	const services = await createAgentSessionServices({
		cwd: dir,
		agentDir: dir,
		modelRuntime,
		resourceLoaderOptions: {
			noSkills: true,
			noPromptTemplates: true,
			noThemes: true,
			extensionFactories: [createLayersExtension(), ...extensions],
		},
	});
	const { session } = await createAgentSessionFromServices({
		services,
		sessionManager: SessionManager.inMemory(dir),
		model,
	});
	const errors: ExtensionError[] = [];
	await session.bindExtensions({
		...bindings,
		onError: (error) => {
			errors.push(error);
			bindings.onError?.(error);
		},
	});
	if (errors.length > 0) throw new Error(`Host startup failed: ${errors.map((error) => error.error).join("; ")}`);
	return {
		dir,
		paths,
		records,
		session,
		faux,
		async prompt(text = "hello") {
			faux.setResponses([fauxAssistantMessage("host answered")]);
			await session.prompt(text);
		},
		async close() {
			await session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" });
			await session.dispose();
			modelRuntime.dispose();
			faux.unregister();
			unsubscribe();
			rmSync(dir, { recursive: true, force: true });
		},
	};
}
