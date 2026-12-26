// Managed release failures leave activation pointers and history intact.
import { execFileSync } from "node:child_process";
import {
	chmodSync,
	existsSync,
	linkSync,
	lstatSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { printHelp } from "../../src/cli/args.ts";
import { APP_NAME, CONFIG_DIR_NAME, PACKAGE_NAME } from "../../src/config.ts";
import { installTarball, readCurrent, releaseRoot, withReleaseLock } from "../../src/layers/release/install.ts";
import { runRollback, runUpdate } from "../../src/layers/release/rollback.ts";

let dir: string;
let home: string;
const brand = { command: APP_NAME, configDir: CONFIG_DIR_NAME, packageName: PACKAGE_NAME };
beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "release-more-"));
	home = join(dir, "home");
	mkdirSync(home);
	vi.stubEnv("HOME", home);
	vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
	rmSync(dir, { recursive: true, force: true });
});
function archive(manifest: Record<string, unknown>, script = "console.log('1.2.3')"): string {
	const source = mkdtempSync(join(dir, "archive-"));
	mkdirSync(join(source, "package"));
	writeFileSync(join(source, "package", "package.json"), JSON.stringify(manifest));
	writeFileSync(join(source, "package", "cli.cjs"), script);
	const file = `${source}.tgz`;
	execFileSync("tar", ["-czf", file, "-C", source, "package"]);
	return file;
}
const manifest = () => ({ name: PACKAGE_NAME, version: "1.2.3", bin: { [APP_NAME]: "cli.cjs" } });

describe("managed release boundary validation", () => {
	it("rejects invalid brands, config paths and current pointers", async () => {
		for (const changed of [{ command: "../bad" }, { packageName: "Invalid!" }])
			await expect(installTarball("unused", home, { ...brand, ...changed })).rejects.toThrow(
				"Invalid release brand",
			);
		expect(() => releaseRoot(home, "../escape")).toThrow("Invalid config directory");
		writeFileSync(join(home, "current-version"), "../escape");
		expect(() => readCurrent(home)).toThrow("Invalid current-version");
	});
	it("rejects a held lock and symlink managed paths", () => {
		const root = join(home, CONFIG_DIR_NAME);
		mkdirSync(join(root, "update.lock"), { recursive: true });
		expect(() => withReleaseLock(root, () => "unexpected")).toThrow();
		rmSync(join(root, "update.lock"), { recursive: true });
		symlinkSync(home, join(root, "releases"));
		expect(() => withReleaseLock(root, () => "unexpected")).toThrow("Managed path is a symlink");
		expect(existsSync(join(root, "update.lock"))).toBe(false);
	});
	it("rejects a managed root redirected outside home", () => {
		symlinkSync(dir, join(home, CONFIG_DIR_NAME));
		expect(() => releaseRoot(home, CONFIG_DIR_NAME)).toThrow("escapes home");
	});
	it.each([{ name: "wrong" }, { version: "invalid" }, { version: "" }])(
		"rejects a malformed release identity %j",
		async (changed) => {
			await expect(installTarball(archive({ ...manifest(), ...changed }), home, brand)).rejects.toThrow(
				"name or version is invalid",
			);
		},
	);
	it.each([undefined, {}, { [APP_NAME]: "/absolute" }, { [APP_NAME]: "../escape" }, { [APP_NAME]: "a\\..\\escape" }])(
		"rejects an unsafe bin %j",
		async (bin) => {
			await expect(installTarball(archive({ ...manifest(), bin }), home, brand)).rejects.toThrow(
				"Invalid release bin",
			);
		},
	);
	it("rejects missing dependencies and duplicate releases", async () => {
		await expect(
			installTarball(archive({ ...manifest(), dependencies: { missing: "1" } }), home, brand),
		).rejects.toThrow("Missing bundled dependency");
		const file = archive(manifest());
		await installTarball(file, home, brand);
		await expect(installTarball(file, home, brand)).rejects.toThrow("already exists");
	});
	it("restores previous history when atomic activation fails", async () => {
		const root = join(home, CONFIG_DIR_NAME);
		mkdirSync(root);
		writeFileSync(join(root, "current-version"), "1.0.0\n");
		writeFileSync(join(root, "previous-version"), "0.9.0\n");
		// A directory in the temporary pointer's place makes the activation write fail.
		mkdirSync(join(root, "current-version.tmp"));
		await expect(installTarball(archive(manifest()), home, brand)).rejects.toThrow();
		expect(readFileSync(join(root, "current-version"), "utf8")).toBe("1.0.0\n");
		expect(readFileSync(join(root, "previous-version"), "utf8")).toBe("0.9.0\n");
		expect(existsSync(join(root, "releases", "1.2.3"))).toBe(false);
	});
	it("removes newly written history when activation fails without prior history", async () => {
		const root = join(home, CONFIG_DIR_NAME);
		mkdirSync(root);
		writeFileSync(join(root, "current-version"), "1.0.0\n");
		mkdirSync(join(root, "current-version.tmp"));
		await expect(installTarball(archive(manifest()), home, brand)).rejects.toThrow();
		expect(existsSync(join(root, "previous-version"))).toBe(false);
	});
	it("clears a temporary pointer file a killed update left behind", async () => {
		const root = join(home, CONFIG_DIR_NAME);
		mkdirSync(root);
		writeFileSync(join(root, "current-version"), "1.0.0\n");
		writeFileSync(join(root, "current-version.tmp"), "left by a killed update");
		await installTarball(archive(manifest()), home, brand);
		expect(readFileSync(join(root, "current-version"), "utf8")).toBe("1.2.3\n");
	});
});

describe("rollback and update usage", () => {
	it("lists both managed commands in CLI help", () => {
		const log = vi.spyOn(console, "log").mockImplementation(() => {});
		printHelp();
		const help = log.mock.calls.flat().join("\n");
		for (const command of ["rollback", "update --from <tgz>"]) {
			expect(help.includes(`${APP_NAME} ${command}`), command).toBe(true);
		}
	});
	it("reports missing, invalid and absent previous releases without changing current", async () => {
		expect(await runRollback([])).toBe(1);
		const root = join(home, CONFIG_DIR_NAME);
		writeFileSync(join(root, "current-version"), "1.2.3\n");
		for (const previous of ["bad", "1.0.0"]) {
			writeFileSync(join(root, "previous-version"), previous);
			expect(await runRollback([])).toBe(1);
			expect(console.error).toHaveBeenLastCalledWith("Previous release is missing or invalid");
			expect(readCurrent(root)).toBe("1.2.3");
		}
	});
	it("rejects extra rollback and malformed update arguments", async () => {
		expect(await runRollback(["extra"])).toBe(1);
		for (const args of [[], ["--from"], ["wrong", "file"], ["--from", ""]]) expect(await runUpdate(args)).toBe(1);
	});
});

describe("update after rollback", () => {
	async function rolledBack() {
		const root = join(home, CONFIG_DIR_NAME);
		const file = archive(manifest());
		await installTarball(archive({ ...manifest(), version: "1.2.2" }, "console.log('1.2.2')"), home, brand);
		expect(await runUpdate(["--from", file])).toBe(0);
		expect(await runRollback([])).toBe(0);
		const target = join(root, "releases", "1.2.3");
		const cli = join(target, "node_modules", PACKAGE_NAME, "cli.cjs");
		return { root, file, target, cli };
	}

	it("reactivates an exact match in place and allows one new rollback", async () => {
		const { root, file, target } = await rolledBack();
		const inode = lstatSync(target).ino;
		expect(await runUpdate(["--from", file])).toBe(0);
		expect(lstatSync(target).ino).toBe(inode);
		expect(readCurrent(root)).toBe("1.2.3");
		expect(await runUpdate(["--from", file])).toBe(1);
		expect(await runRollback([])).toBe(0);
		expect(readCurrent(root)).toBe("1.2.2");
		expect(await runRollback([])).toBe(1);
	});

	it("discards a legacy Node smoke cache before reactivation", async () => {
		const { target, file, cli } = await rolledBack();
		const cache = join(target, ".compile-cache");
		execFileSync(process.execPath, [cli], { env: { HOME: home, NODE_COMPILE_CACHE: cache } });
		expect(readdirSync(cache).length).toBeGreaterThan(0);
		expect(await runUpdate(["--from", file])).toBe(0);
		expect(existsSync(cache)).toBe(false);
	});

	it.each(["fake", "executable", "script", "link", "hardlink", "directory link", "root link"])(
		"rejects an unexpected legacy cache entry: %s",
		async (failure) => {
			const { root, target, file, cli } = await rolledBack();
			const cache = join(target, ".compile-cache");
			const folder = join(cache, "v24.22.2-arm64-964aae3f-501");
			const entry = join(folder, "01234567");
			if (failure === "root link") symlinkSync(home, cache);
			else if (failure === "directory link") {
				mkdirSync(cache);
				symlinkSync(home, folder);
			} else {
				mkdirSync(folder, { recursive: true });
				if (failure === "link") symlinkSync(cli, entry);
				if (failure === "hardlink") linkSync(file, entry);
				if (failure === "fake") writeFileSync(entry, "not bytecode", { mode: 0o600 });
				if (failure === "script") writeFileSync(join(folder, "extra.js"), "", { mode: 0o600 });
				if (failure === "executable") writeFileSync(entry, "#!/bin/sh", { mode: 0o700 });
			}
			expect(await runUpdate(["--from", file])).toBe(1);
			expect(readCurrent(root)).toBe("1.2.2");
			expect(existsSync(cache)).toBe(true);
		},
	);

	it.each(["bytes", "missing", "extra", "hardlink", "symlink", "bin", "mode", "artifact", "activation"])(
		"preserves pointers and the stored release on failure: %s",
		async (failure) => {
			const { root, file, target, cli } = await rolledBack();
			const bin = join(target, "node_modules", ".bin", APP_NAME);
			const backup = join(dir, "backup");
			if (failure === "bytes") writeFileSync(cli, `console.log("1.2.3")`);
			if (failure === "missing") rmSync(cli);
			if (failure === "extra") mkdirSync(join(target, "extra"));
			if (failure === "hardlink") linkSync(cli, backup);
			if (failure === "symlink") {
				writeFileSync(backup, readFileSync(cli));
				rmSync(cli);
				symlinkSync(backup, cli);
			}
			if (failure === "bin") {
				rmSync(bin);
				symlinkSync(cli, bin);
			}
			if (failure === "mode") chmodSync(cli, 0o777);
			if (failure === "activation") mkdirSync(join(root, "current-version.tmp"));
			const supplied = failure === "artifact" ? archive(manifest(), "console.log('1.2.3');") : file;
			expect(await runUpdate(["--from", supplied])).toBe(1);
			expect(readCurrent(root)).toBe("1.2.2");
			expect(existsSync(join(root, "previous-version"))).toBe(false);
			expect(existsSync(target)).toBe(true);
			expect(readdirSync(join(root, "staging"))).toEqual([]);
		},
	);
});
