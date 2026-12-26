// Managed launchers reject poisoned version pointers before invoking a release.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { installTarball } from "../../src/layers/release/install.ts";

describe("round 5 managed launchers", () => {
	it("refuses linked and traversing pointers", async () => {
		const dir = mkdtempSync(join(tmpdir(), "sec5r-release-"));
		try {
			const payload = join(dir, "source", "package");
			mkdirSync(payload, { recursive: true });
			writeFileSync(
				join(payload, "package.json"),
				JSON.stringify({ name: "fixture-engine", version: "1.0.0", bin: { fixture: "cli.mjs" } }),
			);
			writeFileSync(join(payload, "cli.mjs"), 'console.log("1.0.0");');
			const archive = join(dir, "engine.tgz");
			execFileSync("tar", ["-czf", archive, "-C", join(dir, "source"), "package"]);
			await installTarball(archive, join(dir, "home"), {
				command: "fixture",
				packageName: "fixture-engine",
				configDir: ".fixture",
			});
			const root = join(dir, "home", ".fixture");
			const pointer = join(root, "current-version");
			const launcher = join(root, "bin", "fixture");
			const valid = spawnSync(launcher, { encoding: "utf8" });
			expect(valid.error).toBeUndefined();
			expect(valid.status).toBe(0);
			expect(valid.stdout.trim()).toBe("1.0.0");
			const marker = join(dir, "must-not-run");
			const outside = join(dir, "home", "outside", "node_modules", ".bin");
			mkdirSync(outside, { recursive: true });
			writeFileSync(join(outside, "fixture"), `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'ran');`);
			const target = join(dir, "pointer");
			writeFileSync(target, "1.0.0");
			rmSync(pointer);
			symlinkSync(target, pointer);
			const linked = spawnSync(launcher, { encoding: "utf8" });
			expect(linked.error).toBeUndefined();
			expect(linked.status).toBe(1);
			rmSync(pointer);
			writeFileSync(pointer, "../../outside");
			const traversal = spawnSync(launcher, { encoding: "utf8" });
			expect(traversal.error).toBeUndefined();
			expect(traversal.status).toBe(1);
			expect(traversal.stderr).toBe("");
			expect(existsSync(marker)).toBe(false);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
