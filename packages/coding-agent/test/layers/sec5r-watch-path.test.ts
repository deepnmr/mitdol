// A command named without a path is taken only from absolute PATH folders and must be an executable file.
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createWatchFeature } from "../../src/layers/watch.ts";
import { fixture, layer } from "./support/sec3c-host.ts";

describe("round 5 watch command lookup", () => {
	it("skips relative PATH folders and non-executable files", async () => {
		const test = fixture();
		const dir = mkdtempSync(join(tmpdir(), "sec5r-watch-path-"));
		const feature = createWatchFeature({ ...test.host, extensionContext: () => undefined, emitOutput: () => {} });
		try {
			mkdirSync(join(dir, "plain"));
			writeFileSync(join(dir, "plain", "tool-x"), "not executable");
			chmodSync(join(dir, "plain", "tool-x"), 0o644);
			vi.stubEnv("PATH", ["relative-bin", join(dir, "plain")].join(":"));
			expect(() =>
				feature.forLayer(layer).command({ title: "t", command: "tool-x", pattern: "x", cwd: dir }),
			).toThrow(/not found in PATH/);
		} finally {
			await feature.dispose();
			vi.unstubAllEnvs();
			rmSync(dir, { recursive: true, force: true });
			test.cleanup();
		}
	});
});
