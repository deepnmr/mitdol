import { describe, expect, it } from "vitest";
import { ENGINE_OWNER, type NameKind, NameRegistry } from "../../src/layers/registry.ts";

const kinds: NameKind[] = ["tool", "command", "flag", "shortcut", "provider"];
const first = { layer: "first", level: 1 };
const peer = { layer: "peer", level: 1 };
const upper = { layer: "upper", level: 2 };

describe("NameRegistry", () => {
	it.each(kinds)("conflict rule, %s: a same-level layer cannot take a held name", (kind) => {
		const registry = new NameRegistry();
		expect(registry.claim(kind, "name", first, false)).toEqual({ kind: "granted", replaced: undefined });
		expect(registry.claim(kind, "name", peer, false)).toEqual({
			kind: "refused",
			holder: first,
			reason: "same_level",
		});
		expect(registry.claim(kind, "name", peer, true)).toEqual({
			kind: "refused",
			holder: first,
			reason: "same_level",
		});
		expect(registry.owner(kind, "name")).toEqual(first);
	});

	it.each(kinds)("conflict rule, %s: a higher level without override is refused", (kind) => {
		const registry = new NameRegistry();
		registry.claim(kind, "name", first, false);
		expect(registry.claim(kind, "name", upper, false)).toEqual({
			kind: "refused",
			holder: first,
			reason: "override_missing",
		});
		expect(registry.owner(kind, "name")).toEqual(first);
	});

	it.each(kinds)("conflict rule, %s: a higher level with override replaces the holder", (kind) => {
		const registry = new NameRegistry();
		registry.claim(kind, "name", first, false);
		expect(registry.claim(kind, "name", upper, true)).toEqual({ kind: "granted", replaced: first });
		expect(registry.owner(kind, "name")).toEqual(upper);
	});

	it("never lets a lower level take a name from a higher one, with or without override", () => {
		const registry = new NameRegistry();
		registry.claim("tool", "name", upper, false);
		expect(registry.claim("tool", "name", first, true)).toEqual({
			kind: "refused",
			holder: upper,
			reason: "lower_level",
		});
	});

	it("treats engine names as level 0: override takes them, nothing else does", () => {
		const registry = new NameRegistry();
		registry.reserve("tool", ["read"]);
		const engine = { layer: ENGINE_OWNER, level: 0 };
		expect(registry.claim("tool", "read", first, false)).toEqual({
			kind: "refused",
			holder: engine,
			reason: "override_missing",
		});
		expect(registry.claim("tool", "read", first, true)).toEqual({ kind: "granted", replaced: engine });
	});

	it("lets a layer register its own name again and gives every name back on release", () => {
		const registry = new NameRegistry();
		registry.claim("command", "one", first, false);
		registry.claim("tool", "two", first, false);
		expect(registry.claim("command", "one", first, false)).toEqual({ kind: "granted", replaced: undefined });
		registry.release("first");
		expect(registry.owner("command", "one")).toBeUndefined();
		expect(registry.claim("tool", "two", peer, false)).toEqual({ kind: "granted", replaced: undefined });
	});

	it("compares shortcut keys without case and keeps kinds apart", () => {
		const registry = new NameRegistry();
		registry.claim("shortcut", "Ctrl+K", first, false);
		expect(registry.claim("shortcut", "ctrl+k", peer, false).kind).toBe("refused");
		expect(registry.claim("tool", "ctrl+k", peer, false).kind).toBe("granted");
		expect(registry.list("shortcut")).toEqual([{ name: "ctrl+k", owner: first }]);
	});
});
