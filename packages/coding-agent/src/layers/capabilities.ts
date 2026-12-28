// The engine features a layer can rely on, each with its own version. A layer checks this list instead of
// assuming a feature exists; the status report prints it.

import type { LayerCapability } from "./api-types.ts";

/** Every capability of this engine build, in the order the layer API documents them. */
export const ENGINE_CAPABILITIES: readonly LayerCapability[] = [
	{ name: "tools", version: "1.1.0" },
	{ name: "commands", version: "1.0.0" },
	{ name: "flags", version: "1.0.0" },
	{ name: "shortcuts", version: "1.0.0" },
	{ name: "providers", version: "1.0.0" },
	{ name: "hooks", version: "1.0.0" },
	{ name: "ui", version: "1.1.0" },
	{ name: "rpc", version: "1.0.0" },
	{ name: "events-output", version: "1.0.0" },
	{ name: "settings", version: "1.0.0" },
	{ name: "session-entries", version: "1.0.0" },
	{ name: "models", version: "1.1.0" },
	{ name: "session-control", version: "1.0.0" },
	{ name: "layer-api-exchange", version: "1.0.0" },
	{ name: "children", version: "1.0.0" },
	{ name: "jobs", version: "1.0.0" },
	{ name: "wake", version: "1.0.0" },
	{ name: "watch", version: "1.0.0" },
	{ name: "opened-sessions", version: "1.0.0" },
	{ name: "permissions", version: "1.1.0" },
	{ name: "secret-redaction", version: "1.0.0" },
	{ name: "fallback-models", version: "1.0.0" },
	{ name: "product-launcher", version: "1.0.0" },
];
