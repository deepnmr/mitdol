// The public entry of the layer API: the types a layer is written against and the API version.
// Engine-internal pieces (the host, the features) are imported from their own files, never from here.

export type * from "./api-types.ts";
export type { LayerDiagnostic, LayerErrorCode } from "./errors.ts";
export { LayerError } from "./errors.ts";
export type { LayerEventMap, LayerEventName } from "./events.ts";
export { LAYER_EVENT_NAMES } from "./events.ts";
export type { LayerManifest, LayerProduct } from "./manifest.ts";
export { ENGINE_API_VERSION } from "./version.ts";
