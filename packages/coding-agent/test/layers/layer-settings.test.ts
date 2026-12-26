// Layer settings validation, persistence and isolation.
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Type } from "typebox";
import { afterEach, describe, expect, it } from "vitest";
import { createLayerSettings, layerDataDir } from "../../src/layers/layer-settings.ts";

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
function fixture() {
	const dir = mkdtempSync(join(tmpdir(), "small-settings-"));
	dirs.push(dir);
	return { dir, settings: createLayerSettings(join(dir, "agent"), "alpha") };
}
const schema = Type.Object({ count: Type.Number(), label: Type.String() }, { additionalProperties: false });

describe("settings declaration", () => {
	it("requires one definition with valid defaults", () => {
		const { settings } = fixture();
		expect(() => settings.get()).toThrow(/define/);
		expect(() => settings.set({ count: 1 })).toThrow(/define/);
		expect(() => settings.define(schema, { count: "bad" })).toThrow(/defaults/);
		settings.define(schema, { count: 1, label: "default" });
		expect(() => settings.define(schema, { count: 1, label: "default" })).toThrow(/already/);
		expect(settings.get()).toEqual({ count: 1, label: "default" });
	});
});

describe("settings files", () => {
	it("atomically replaces patches, preserves other fields and isolates layers", () => {
		const { dir, settings } = fixture();
		settings.define(schema, { count: 0, label: "default" });
		expect(settings.path()).toBe(join(dir, "agent", "layer-data", "alpha", "settings.json"));
		expect(layerDataDir(join(dir, "agent"), "alpha")).toBe(join(dir, "agent", "layer-data", "alpha"));
		settings.set({ count: 2 });
		const inode = statSync(settings.path()).ino;
		settings.set({ label: "saved" });
		expect(statSync(settings.path()).ino).not.toBe(inode);
		expect(statSync(settings.path()).mode & 0o777).toBe(0o600);
		expect(settings.get()).toEqual({ count: 2, label: "saved" });
		const previous = readFileSync(settings.path(), "utf8");
		expect(() => settings.set({ count: "invalid" })).toThrow(/new values/);
		expect(readFileSync(settings.path(), "utf8")).toBe(previous);
		const other = createLayerSettings(join(dir, "agent"), "beta");
		other.define(schema, { count: 8, label: "other" });
		expect(other.get()).toEqual({ count: 8, label: "other" });
		expect(existsSync(other.path())).toBe(false);
		expect(settings.stateDir()).toBe(join(dir, "agent", "layer-data", "alpha", "state"));
		expect(readdirSync(layerDataDir(join(dir, "agent"), "alpha")).sort()).toEqual(["settings.json", "state"]);
	});

	it("rejects a stored file it cannot use, whether the syntax or the shape is wrong, naming the file", () => {
		const { settings } = fixture();
		settings.define(schema, { count: 1, label: "default" });
		settings.set({});
		// The same typed error for every kind of unusable content: never silent defaults for one kind and an
		// exception for another.
		for (const content of ["null", "[]", "2", JSON.stringify({ count: "wrong" }), "{"]) {
			writeFileSync(settings.path(), content);
			for (const use of [() => settings.get(), () => settings.set({ count: 2 })]) {
				expect(use).toThrow(expect.objectContaining({ code: "LAYER_SETTINGS_INVALID" }));
				expect(use).toThrow(settings.path());
			}
			// The file is left as it is for the user to repair.
			expect(readFileSync(settings.path(), "utf8")).toBe(content);
		}
	});
});
