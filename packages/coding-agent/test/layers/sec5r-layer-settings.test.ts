// Every layer data path is private, and stored settings are bounded regular files.
import { chmodSync, mkdirSync, mkdtempSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Type } from "typebox";
import { describe, expect, it } from "vitest";
import { createLayerSettings } from "../../src/layers/layer-settings.ts";

describe("round 5 layer settings files", () => {
	it("resolves a linked agent root once while refusing links below that root", () => {
		const dir = mkdtempSync(join(tmpdir(), "sec5r-root-"));
		try {
			const real = join(dir, "real");
			mkdirSync(real);
			const alias = join(dir, "agent");
			symlinkSync(real, alias);
			const settings = createLayerSettings(alias, "alpha");
			settings.define(Type.Object({ count: Type.Number() }), { count: 1 });
			expect(settings.path()).toBe(join(real, "layer-data", "alpha", "settings.json"));
			settings.set({ count: 2 });
			expect(settings.get()).toEqual({ count: 2 });
			const outside = join(dir, "outside");
			mkdirSync(outside);
			symlinkSync(outside, join(real, "layer-data", "alpha", "state"));
			expect(() => settings.stateDir()).toThrow(/unsafe/);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
	it("refuses links in each data directory and in the stored file", () => {
		const dir = mkdtempSync(join(tmpdir(), "sec5r-settings-"));
		try {
			for (const component of ["layer-data", "alpha", "state", "settings.json"]) {
				const agent = join(dir, component.replace(".", "-"));
				const settings = createLayerSettings(agent, "alpha");
				settings.define(Type.Object({ count: Type.Number() }), { count: 1 });
				const link =
					component === "layer-data"
						? join(agent, component)
						: component === "alpha"
							? dirname(settings.path())
							: join(dirname(settings.path()), component);
				mkdirSync(dirname(link), { recursive: true });
				const target = join(dir, `target-${component}`);
				if (component === "settings.json") writeFileSync(target, '{"count":2}');
				else mkdirSync(target);
				symlinkSync(target, link);
				if (component === "state") expect(() => settings.stateDir()).toThrow(/unsafe/);
				else expect(() => settings.get()).toThrow(/unsafe/);
			}
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
	it("repairs state directory modes and omits malformed file content from errors", () => {
		const dir = mkdtempSync(join(tmpdir(), "sec5r-settings-"));
		try {
			const settings = createLayerSettings(dir, "alpha");
			settings.define(Type.Object({ count: Type.Number() }), { count: 1 });
			const state = settings.stateDir();
			chmodSync(state, 0o755);
			settings.stateDir();
			expect(statSync(state).mode & 0o777).toBe(0o700);
			writeFileSync(settings.path(), "sensitive-content-is-not-json");
			expect(() => settings.get()).toThrow(/invalid stored settings/);
			try {
				settings.get();
			} catch (error) {
				expect(String(error)).not.toContain("sensitive-content");
			}
			writeFileSync(settings.path(), " ".repeat(1_048_577));
			expect(() => settings.get()).toThrow(/invalid stored settings/);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
