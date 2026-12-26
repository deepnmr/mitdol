// Security regressions for launcher writes and manifest-derived shell input.
// vitest: isolated (the product face is read once per process)
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { writeLauncher } from "../../src/layers/product.ts";

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
function fixture(folder = "layer") {
	const root = mkdtempSync(join(tmpdir(), "sec3c-product-"));
	dirs.push(root);
	const layer = join(root, folder);
	const bin = join(root, "bin");
	mkdirSync(layer);
	mkdirSync(bin);
	const manifest = {
		name: "safe-layer",
		version: "1.0.0",
		level: 1,
		engine: "*",
		product: { command: "safe", displayName: "Safe", configDir: ".safe" },
	};
	writeFileSync(join(layer, "layer.json"), JSON.stringify(manifest));
	const engine = {
		execPath: process.execPath,
		entry: "entry.js",
		execArgv: ["--inspect", "--require", "./attack.cjs"],
	};
	return { root, layer, bin, manifest, engine };
}
describe("secure launchers", () => {
	it("refuses symlink targets and folders without changing their destinations", () => {
		const f = fixture();
		const victim = join(f.root, "victim");
		writeFileSync(victim, "keep");
		symlinkSync(victim, join(f.bin, "safe"));
		expect(() => writeLauncher(f.layer, [], f.bin, f.engine, true)).toThrow(/symbolic link/);
		expect(readFileSync(victim, "utf8")).toBe("keep");
		const alias = join(f.root, "alias");
		symlinkSync(f.bin, alias);
		expect(() => writeLauncher(f.layer, [], alias, f.engine)).toThrow(/symbolic link/);
	});
	it("requires force for unrelated files and replaces marked launchers with private executables", () => {
		const f = fixture();
		const path = join(f.bin, "safe");
		writeFileSync(path, "keep");
		expect(() => writeLauncher(f.layer, [], f.bin, f.engine)).toThrow(/--force/);
		writeLauncher(f.layer, [], f.bin, f.engine, true);
		writeLauncher(f.layer, [], f.bin, f.engine);
		expect(statSync(path).mode & 0o777).toBe(0o700);
		const text = readFileSync(path, "utf8");
		expect(text).not.toMatch(/--inspect|--require|attack/);
		expect(text).toContain(join(process.cwd(), "entry.js"));
	});
	it.each(["name", "version", "command"])("validates %s at launcher generation", (field) => {
		const f = fixture();
		if (field === "command") f.manifest.product.command = "../outside";
		else if (field === "name") f.manifest.name = "safe\necho injected";
		else f.manifest.version = "1.0.0\necho injected";
		writeFileSync(join(f.layer, "layer.json"), JSON.stringify(f.manifest));
		expect(() => writeLauncher(f.layer, [], f.bin, f.engine)).toThrow();
	});
	it("refuses delimiters in any resolved layer folder", () => {
		const f = fixture(`layer${delimiter}injected`);
		expect(() => writeLauncher(f.layer, [], f.bin, f.engine)).toThrow(/cannot contain/);
	});
});
