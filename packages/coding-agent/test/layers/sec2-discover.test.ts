import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { discoverLayers, readLayerFlags } from "../../src/layers/discover.ts";

const folders: string[] = [];
afterEach(() => {
	for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});
describe("discovery security boundaries", () => {
	it("accumulates layer flags in order and stops at the option terminator", () => {
		expect(
			readLayerFlags(
				["--layer", "one", "--layer=two", "--", "--layer=evil", "--trust-layer"],
				"layer",
				"trust-layer",
			),
		).toEqual({ paths: ["one", "two"], trust: false });
	});
	it.each(["--system-prompt", "--provider", "--name", "--extension"])("does not interpret the value of %s", (flag) => {
		expect(readLayerFlags([flag, "--trust-layer", "--layer", `one${delimiter}two`], "layer", "trust-layer")).toEqual({
			paths: ["one", "two"],
			trust: false,
		});
	});
	it("refuses linked and oversized manifest files without disclosing parse input", () => {
		const dir = mkdtempSync(join(tmpdir(), "sec2-discover-"));
		folders.push(dir);
		const candidate = join(dir, "candidate");
		mkdirSync(candidate);
		const manifest = join(candidate, "layer.json");
		const secret = join(dir, "secret");
		writeFileSync(secret, "secret-untrusted-text");
		symlinkSync(secret, manifest);
		const scan = () => discoverLayers({ agentDir: dir, settingsPaths: [], flagPaths: [candidate], cwd: dir }, 2);
		expect(scan().unreadable[0]?.message).not.toContain("secret-untrusted-text");
		rmSync(manifest);
		writeFileSync(
			manifest,
			JSON.stringify({
				name: "safe-layer",
				version: "1.0.0",
				level: 1,
				engine: "*",
				description: "x".repeat(65536),
			}),
		);
		expect(scan().candidates).toEqual([]);
	});
	it("rejects entry symlinks escaping the layer folder", () => {
		const dir = mkdtempSync(join(tmpdir(), "sec2-discover-"));
		folders.push(dir);
		const candidate = join(dir, "candidate");
		mkdirSync(candidate);
		writeFileSync(
			join(candidate, "layer.json"),
			JSON.stringify({ name: "safe-layer", version: "1.0.0", level: 1, engine: "*" }),
		);
		writeFileSync(join(dir, "outside.ts"), "export default () => {};");
		symlinkSync(join(dir, "outside.ts"), join(candidate, "index.ts"));
		expect(
			discoverLayers({ agentDir: dir, settingsPaths: [], flagPaths: [candidate], cwd: dir }, 2).candidates,
		).toEqual([]);
	});
});
