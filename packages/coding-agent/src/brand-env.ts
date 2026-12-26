import { ENV_PREFIX } from "./brand-prefix.generated.ts";

/** Normalize the public environment before modules read the internal PI variables. */
export function applyBrandEnv(
	prefix: string = ENV_PREFIX,
	env: NodeJS.ProcessEnv = process.env,
	platform: NodeJS.Platform = process.platform,
): void {
	if (prefix === "PI") return;
	for (const key of Object.keys(env)) {
		if ((platform === "win32" ? key.toUpperCase() : key).startsWith("PI_")) delete env[key];
	}
	for (const [key, value] of Object.entries(env)) {
		const normalized = platform === "win32" ? key.toUpperCase() : key;
		if (normalized.startsWith(`${prefix}_`)) env[`PI_${normalized.slice(prefix.length + 1)}`] = value;
	}
}

// This module has a side effect at import (the call below) and must run before anything reads the environment:
// only the entry files import it, first. It imports nothing but its own generated prefix, and code that needs a
// helper imports `brand-vars.ts`, never this file: so a bundler has no reason to run another module before it.
applyBrandEnv();
