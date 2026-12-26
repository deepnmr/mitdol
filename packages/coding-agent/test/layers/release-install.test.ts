import { execFileSync } from "node:child_process";
import {
	existsSync,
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
import { APP_NAME, CONFIG_DIR_NAME, PACKAGE_NAME } from "../../src/config.ts";
import { installTarball } from "../../src/layers/release/install.ts";
import { runRollback, runUpdate } from "../../src/layers/release/rollback.ts";

let temporary: string;
let home: string;
const brand = { command: APP_NAME, configDir: CONFIG_DIR_NAME, packageName: PACKAGE_NAME };

function tarball(version: string, output = version): string {
	const source = join(temporary, `source-${version}`);
	const payload = join(source, "package");
	mkdirSync(payload, { recursive: true });
	writeFileSync(
		join(payload, "package.json"),
		JSON.stringify({ name: PACKAGE_NAME, version, bin: { [APP_NAME]: "cli.mjs" }, type: "module" }),
	);
	writeFileSync(join(payload, "cli.mjs"), `console.log(${JSON.stringify(output)});\n`);
	const archive = join(temporary, `${version}.tgz`);
	execFileSync("tar", ["-czf", archive, "-C", source, "package"]);
	return archive;
}

beforeEach(() => {
	temporary = mkdtempSync(join(tmpdir(), "u14-test-"));
	home = join(temporary, "home");
	mkdirSync(home);
	vi.stubEnv("HOME", home);
});

afterEach(() => {
	rmSync(temporary, { recursive: true, force: true });
	vi.unstubAllEnvs();
	vi.restoreAllMocks();
});

describe("managed local release installation", () => {
	it("switches pointer and history, keeps previous releases and settings/session bytes", async () => {
		const root = join(home, CONFIG_DIR_NAME);
		await installTarball(tarball("1.0.0"), home, brand);
		mkdirSync(join(root, "agent/sessions"), { recursive: true });
		const settings = Buffer.from('{"theme":"dark"}\n');
		const session = Buffer.from('{"type":"message","text":"keep"}\n');
		writeFileSync(join(root, "agent/settings.json"), settings);
		writeFileSync(join(root, "agent/sessions/sentinel.jsonl"), session);
		expect(await runUpdate(["--from", tarball("1.0.1")])).toBe(0);
		expect(readFileSync(join(root, "current-version"), "utf8")).toBe("1.0.1\n");
		expect(readFileSync(join(root, "previous-version"), "utf8")).toBe("1.0.0\n");
		expect(readdirSync(join(root, "releases")).sort()).toEqual(["1.0.0", "1.0.1"]);
		expect(execFileSync(join(root, "bin", APP_NAME), ["--version"], { encoding: "utf8" }).trim()).toBe("1.0.1");
		expect(readFileSync(join(root, "agent/settings.json"))).toEqual(settings);
		expect(readFileSync(join(root, "agent/sessions/sentinel.jsonl"))).toEqual(session);
	});

	it("leaves pointer, history and releases intact after corrupt and failing tarballs", async () => {
		const root = join(home, CONFIG_DIR_NAME);
		await installTarball(tarball("1.0.0"), home, brand);
		await installTarball(tarball("1.0.1"), home, brand);
		const corrupt = join(temporary, "corrupt.tgz");
		writeFileSync(corrupt, "not a tarball");
		for (const archive of [corrupt, tarball("1.0.2", "wrong")]) {
			expect(await runUpdate(["--from", archive])).toBe(1);
			expect(readFileSync(join(root, "current-version"), "utf8")).toBe("1.0.1\n");
			expect(readFileSync(join(root, "previous-version"), "utf8")).toBe("1.0.0\n");
			expect(readdirSync(join(root, "releases")).sort()).toEqual(["1.0.0", "1.0.1"]);
			expect(readdirSync(join(root, "staging"))).toEqual([]);
		}
	});

	it("rejects link archives without activating a release", async () => {
		const source = join(temporary, "unsafe");
		mkdirSync(join(source, "package"), { recursive: true });
		symlinkSync("/private/tmp", join(source, "package/escape"));
		const archive = join(temporary, "unsafe.tgz");
		execFileSync("tar", ["-czf", archive, "-C", source, "package"]);
		await expect(installTarball(archive, home, brand)).rejects.toThrow("links and special files");
		expect(existsSync(join(home, CONFIG_DIR_NAME, "current-version"))).toBe(false);
	});

	it("prints the synthetic install, update, rollback and failed update transcript", async () => {
		const root = join(home, CONFIG_DIR_NAME);
		const version = () => execFileSync(join(root, "bin", APP_NAME), ["--version"], { encoding: "utf8" }).trim();
		await installTarball(tarball("1.0.0"), home, brand);
		console.log(`install -> ${version()}`);
		expect(await runUpdate(["--from", tarball("1.0.1")])).toBe(0);
		console.log(`update -> ${version()}`);
		expect(await runRollback([])).toBe(0);
		console.log(`rollback -> ${version()}`);
		expect(await runRollback([])).toBe(1);
		console.log(`second rollback exit 1 -> ${version()}`);
		const corrupt = join(temporary, "corrupt.tgz");
		writeFileSync(corrupt, "broken");
		expect(await runUpdate(["--from", corrupt])).toBe(1);
		console.log(`corrupt update exit 1 -> ${version()}`);
		expect(version()).toBe("1.0.0");
	});
});
