// The version of the layer API. A layer's manifest states the range it was written for (`engine`).

/**
 * Version of the layer API (semver). Major: a layer written for the previous major may break. Minor: additions only.
 * The recorded surface in `api.snapshot.json` must change together with this value.
 */
export const ENGINE_API_VERSION = "1.4.0";
