// Setting engine-decided variables under the brand's names. No side effect at import (see brand-env.ts).
import { BRAND } from "./brand.generated.ts";

/** Public spelling of an internal engine environment variable. */
export function engineVariableName(name: string): string {
	return `${BRAND.envPrefix}_${name}`;
}

/**
 * Sets a variable the engine itself decides (such as offline mode) under both names: the internal one this
 * process reads, and the public one, because a child engine process drops inherited internal names at its start.
 */
export function setEngineVariable(name: string, value: string, env: NodeJS.ProcessEnv = process.env): void {
	env[`PI_${name}`] = value;
	if (BRAND.envPrefix !== "PI") env[`${BRAND.envPrefix}_${name}`] = value;
}

/** Removes an engine variable under both names, so nothing started later inherits it. */
export function clearEngineVariable(name: string, env: NodeJS.ProcessEnv = process.env): void {
	delete env[`PI_${name}`];
	delete env[`${BRAND.envPrefix}_${name}`];
}
