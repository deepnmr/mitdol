// Registry security regressions preserve first ownership through failed overrides.
import { describe, expect, it } from "vitest";
import { NameRegistry } from "../../src/layers/registry.ts";

describe("registry security", () => {
	it("restores the first owner after take, refuse, release, take again", () => {
		const registry = new NameRegistry();
		registry.reserve("tool", ["read"]);
		expect(registry.claim("tool", "read", { layer: "higher", level: 2 }, true).kind).toBe("granted");
		expect(registry.claim("tool", "read", { layer: "later", level: 2 }, false).kind).toBe("refused");
		registry.release("higher");
		expect(registry.owner("tool", "read")).toEqual({ layer: "engine", level: 0 });
		expect(registry.claim("tool", "read", { layer: "later", level: 1 }, false).kind).toBe("refused");
	});
	it("removes failed owners from beneath an active override", () => {
		const registry = new NameRegistry();
		registry.reserve("tool", ["read"]);
		registry.claim("tool", "read", { layer: "lower", level: 1 }, true);
		registry.claim("tool", "read", { layer: "higher", level: 2 }, true);
		registry.release("lower");
		registry.release("higher");
		expect(registry.owner("tool", "read")?.layer).toBe("engine");
	});
	it.each([
		["esc", "escape"],
		["return", "enter"],
		["SHIFT+CTRL+P", "ctrl+shift+p"],
	])("unifies %s and %s", (alias, canonical) => {
		const registry = new NameRegistry();
		registry.reserve("shortcut", [canonical]);
		expect(registry.claim("shortcut", alias, { layer: "layer", level: 1 }, false).kind).toBe("refused");
	});
	it.each(["x+ctrl+p", "ctrl+ctrl+p", "control+p", "cmd+p", "opt+p"])("rejects unsupported TUI spelling %s", (key) => {
		expect(() => new NameRegistry().claim("shortcut", key, { layer: "layer", level: 1 }, false)).toThrow(
			/invalid shortcut/,
		);
	});
});
