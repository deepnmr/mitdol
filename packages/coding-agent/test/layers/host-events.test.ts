// The host passes every documented engine event on to a layer's handler, with the layer-facing context.
// The engine side is a recording stand-in: what is under test is the host's own subscription and dispatch.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ExtensionAPI, ExtensionContext } from "../../src/core/extensions/types.ts";
import { ENGINE_OWN_EVENTS, LAYER_EVENT_NAMES } from "../../src/layers/events.ts";
import { createLayersExtension } from "../../src/layers/host.ts";

type Handler = (event: unknown, context: ExtensionContext) => unknown;
interface Seen {
	name: string;
	event: unknown;
	hasSession: boolean;
	mode: string;
}

const upstreamEvents = LAYER_EVENT_NAMES.filter((name) => !ENGINE_OWN_EVENTS.has(name));
const handlers = new Map<string, Handler[]>();
const seen: Seen[] = [];
let root: string;

/** An engine API stand-in: records `on`, answers every other call with nothing. */
function recordingApi(): ExtensionAPI {
	const target = {
		on: (name: string, handler: Handler) => {
			handlers.set(name, [...(handlers.get(name) ?? []), handler]);
			return () => {};
		},
		getFlag: () => undefined,
	};
	return new Proxy(target, {
		get: (object, key) => (key in object ? object[key as keyof typeof object] : () => undefined),
	}) as unknown as ExtensionAPI;
}

const context = {
	mode: "print",
	hasUI: false,
	cwd: "/",
	ui: {},
	signal: undefined,
	model: undefined,
	isIdle: () => true,
	sessionManager: { getSessionId: () => "session", getSessionFile: () => undefined, getBranch: () => [] },
} as unknown as ExtensionContext;

beforeAll(async () => {
	root = mkdtempSync(join(tmpdir(), "host-events-"));
	const layerDir = join(root, "listener");
	mkdirSync(layerDir);
	writeFileSync(
		join(layerDir, "layer.json"),
		JSON.stringify({ name: "listener", version: "1.0.0", level: 1, engine: "^1.0.0", main: "index.mjs" }),
	);
	writeFileSync(
		join(layerDir, "index.mjs"),
		`export default function setup(api) {
	for (const name of ${JSON.stringify(LAYER_EVENT_NAMES)}) {
		api.on(name, (event, context) => {
			globalThis.__hostEventsSeen({ name, event, hasSession: typeof context.session.id === "function", mode: context.mode });
			return name === "tool_call" ? { block: true, reason: "from the layer" } : undefined;
		});
	}
}
`,
	);
	(globalThis as { __hostEventsSeen?: (entry: Seen) => void }).__hostEventsSeen = (entry) => seen.push(entry);
	await createLayersExtension({ agentDir: join(root, "agent"), paths: [layerDir], trusted: true })(recordingApi());
});

afterAll(() => {
	delete (globalThis as { __hostEventsSeen?: unknown }).__hostEventsSeen;
	rmSync(root, { recursive: true, force: true });
});

describe("layer host events", () => {
	it("lists at least 40 upstream events", () => {
		expect(upstreamEvents.length).toBeGreaterThanOrEqual(40);
	});

	it.each(upstreamEvents)("delivers %s to the layer's handler with the layer context", async (name) => {
		const registered = handlers.get(name) ?? [];
		// Model framing and inbox readiness follow layer hooks; other host wiring comes first.
		const layerHandler =
			name === "context_with_system" || name === "session_start" ? registered.at(-2) : registered.at(-1);
		expect(layerHandler).toBeDefined();
		const event = { type: name, marker: `payload of ${name}` };
		const before = seen.length;
		const result = await layerHandler?.(event, context);
		expect(seen.slice(before)).toEqual([{ name, event, hasSession: true, mode: "print" }]);
		expect(result).toEqual(name === "tool_call" ? { block: true, reason: "from the layer" } : undefined);
	});

	it("delivers nothing through the engine's subscription for an event the engine raises itself", () => {
		for (const name of ENGINE_OWN_EVENTS) expect(handlers.has(name)).toBe(false);
	});
});
