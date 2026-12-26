// Layer folder discovery and command line parsing.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { discoverLayers, readLayerFlags } from "../../src/layers/discover.ts";

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
function folder(base: string, name: string, raw: unknown = { name, version: "1.0.0", level: 1, engine: "*" }) {
	const path = join(base, name);
	mkdirSync(path, { recursive: true });
	writeFileSync(join(path, "layer.json"), JSON.stringify(raw));
	writeFileSync(join(path, "index.ts"), "export default () => {};\n");
	return realpathSync(path);
}

describe("layer flags", () => {
	it("parses separate and equals values, empty segments, custom flags and repeated occurrences", () => {
		expect(readLayerFlags([], "layer", "trust-layer")).toEqual({ paths: [], trust: false });
		expect(
			readLayerFlags(["--layer", `a${delimiter}${delimiter}b`, "--trust-layer"], "layer", "trust-layer"),
		).toEqual({ paths: ["a", "b"], trust: true });
		// A flag given more than once adds up, in order: no occurrence can silently replace another.
		expect(readLayerFlags(["--mount=old", `--mount=a${delimiter}b`, "--trusted"], "mount", "trusted")).toEqual({
			paths: ["old", "a", "b"],
			trust: true,
		});
		expect(readLayerFlags(["--layer"], "layer", "trust-layer").paths).toEqual([]);
	});
});

describe("layer sources", () => {
	it("deduplicates real paths and preserves installed, settings, flag order", () => {
		const dir = mkdtempSync(join(tmpdir(), "small-discover-"));
		dirs.push(dir);
		const agentDir = join(dir, "agent");
		const installed = folder(join(agentDir, "layers"), "alpha");
		mkdirSync(join(agentDir, "layers", "ignored"));
		const settings = folder(dir, "beta");
		const flagged = folder(dir, "gamma");
		symlinkSync(settings, join(dir, "alias"));
		const result = discoverLayers(
			{
				agentDir,
				cwd: dir,
				settingsPaths: [join(dir, "beta"), join(dir, "alias")],
				flagPaths: [installed, flagged],
			},
			2,
		);
		expect(result.candidates.map((item) => item.source)).toEqual([installed, settings, flagged]);
		expect(result.unreadable).toEqual([]);
	});

	it("reports missing folders, absent and malformed manifests and named validation failures", () => {
		const dir = mkdtempSync(join(tmpdir(), "small-discover-"));
		dirs.push(dir);
		mkdirSync(join(dir, "empty"));
		const malformed = folder(dir, "malformed");
		writeFileSync(join(malformed, "layer.json"), "{");
		folder(dir, "invalid", { name: "invalid", version: "bad" });
		const result = discoverLayers(
			{
				agentDir: dir,
				cwd: dir,
				settingsPaths: ["missing", "empty", "malformed", "invalid"].map((name) => join(dir, name)),
				flagPaths: [],
			},
			2,
		);
		expect(result.candidates).toEqual([]);
		expect(result.unreadable.map(({ name, reason }) => ({ name, reason }))).toEqual([
			{ name: undefined, reason: "folder_missing" },
			{ name: undefined, reason: "manifest_unreadable" },
			{ name: undefined, reason: "manifest_unreadable" },
			{ name: "invalid", reason: "version_invalid" },
		]);
		expect(result.unreadable.every((item) => item.message.length > 0)).toBe(true);
	});
});
