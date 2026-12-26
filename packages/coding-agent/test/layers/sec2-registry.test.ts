import { describe, expect, it } from "vitest";
import { NameRegistry } from "../../src/layers/registry.ts";

describe("registry owner security", () => {
	it("cannot impersonate or release engine reservations", () => {
		const registry = new NameRegistry();
		registry.reserve("tool", ["bash"]);
		expect(registry.claim("tool", "bash", { layer: "engine", level: 1 }, false).kind).toBe("refused");
		registry.release("engine");
		expect(registry.owner("tool", "bash")?.level).toBe(0);
	});
	it("compares shortcut modifier order by physical key", () => {
		const registry = new NameRegistry();
		registry.reserve("shortcut", ["ctrl+shift+p"]);
		expect(registry.claim("shortcut", "shift+ctrl+p", { layer: "safe-layer", level: 1 }, false).kind).toBe("refused");
	});
});
