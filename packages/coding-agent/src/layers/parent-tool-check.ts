// Child sessions inherit the parent's complete extension guard chain, keyed by its session manager.
import type { ToolCallEvent, ToolCallEventResult } from "../core/extensions/types.ts";

interface ParentTools {
	check(event: ToolCallEvent): Promise<ToolCallEventResult | undefined>;
	overrides(): readonly string[];
}
const parents = new WeakMap<object, ParentTools>();

/** Registers the engine-owned parent tool chain and extension overrides for child sessions. */
export function setParentTools(session: object, tools: ParentTools): void {
	parents.set(session, tools);
}

/** Returns the parent's tool guards and override names, when its engine runtime is installed. */
export function getParentTools(session: object): ParentTools | undefined {
	return parents.get(session);
}
