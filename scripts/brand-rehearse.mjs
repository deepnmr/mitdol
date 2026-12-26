// Brand generation and later CLI probes trust the developer's own working tree.
import { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const temp = mkdtempSync(join(tmpdir(), "brand-rehearse."));
let failed = false;
function check(name, passes, detail = "") {
	console.log(`${passes ? "PASS" : "FAIL"}: ${name}${detail ? `: ${detail}` : ""}`);
	if (!passes) failed = true;
}
try {
	const copy = join(temp, "repo");
	// Preserve relative links, then verify that every retained link stays in the disposable checkout.
	cpSync(root, copy, {
		recursive: true,
		verbatimSymlinks: true,
		filter: (path) => !path.slice(root.length).split("/").some((part) => ["node_modules", ".git", "dist", "target"].includes(part)),
	});
	const boundary = realpathSync(copy);
	const checkLinks = (directory) => {
		for (const entry of readdirSync(directory, { withFileTypes: true })) {
			const path = join(directory, entry.name);
			if (entry.isSymbolicLink()) {
				const lexical = resolve(dirname(path), readlinkSync(path));
				if (lexical !== boundary && !lexical.startsWith(`${boundary}${sep}`)) throw new Error(`symlink escapes rehearsal: ${path}`);
				const target = realpathSync(path);
				if (target !== boundary && !target.startsWith(`${boundary}${sep}`)) throw new Error(`symlink escapes rehearsal: ${path}`);
			} else if (entry.isDirectory()) checkLinks(path);
		}
	};
	checkLinks(copy);
	const brandPath = join(copy, "brand.json");
	const brand = JSON.parse(readFileSync(brandPath, "utf8"));
	const oldConfigDir = brand.configDir;
	Object.assign(brand, { name: "zzbrand", command: "zzbrand", displayName: "zzbrand", configDir: ".zzbrand", envPrefix: "ZZBRAND" });
	writeFileSync(brandPath, `${JSON.stringify(brand, null, "\t")}\n`);
	const home = join(temp, "home");
	const override = join(temp, "override");
	const trap = join(temp, "trap");
	mkdirSync(home);
	mkdirSync(trap);
	const env = { ...process.env, HOME: home, PI_CODING_AGENT_DIR: trap, PI_CODING_AGENT_SESSION_DIR: trap, ZZBRAND_OFFLINE: "1" };
	const generated = spawnSync(process.execPath, ["scripts/brand.mjs", "--apply"], { cwd: copy, env, encoding: "utf8" });
	check("brand regeneration", generated.status === 0, generated.stderr.trim());
	symlinkSync(join(root, "node_modules"), join(copy, "node_modules"), "dir");
	const resolver = pathToFileURL(join(copy, "packages/coding-agent/src/experimental/source-resolver.ts")).href;
	const args = ["--import", resolver, join(copy, "packages/coding-agent/src/cli.ts")];
	const run = (argsTail, extraEnv = {}) => spawnSync(process.execPath, [...args, ...argsTail], { cwd: copy, env: { ...env, ...extraEnv }, encoding: "utf8", timeout: 60000 });
	const version = run(["--version"]);
	check("renamed CLI --version", version.status === 0 && version.stdout.trim() === brand.version, version.stderr.trim());
	const help = run(["--help"]);
	check("renamed CLI --help", help.status === 0 && help.stdout.includes(brand.command), help.stderr.trim());
	const models = run(["--offline", "--list-models"]);
	check("offline startup", models.status === 0, models.stderr.trim());
	check("renamed config directory", existsSync(join(home, brand.configDir)) && !existsSync(join(home, ".pi")) && !existsSync(join(home, oldConfigDir)));
	const sessionSource = `import { SessionManager } from ${JSON.stringify(pathToFileURL(join(copy, "packages/coding-agent/src/core/session-manager.ts")).href)}; const session = SessionManager.create(process.cwd()); session.appendMessage({role:"user",content:"rename rehearsal",timestamp:Date.now()}); console.log(session.getSessionFile());`;
	const sessionProbe = run(["--offline", "--list-models"], { ZZBRAND_CODING_AGENT_DIR: override });
	check("public agent directory override", sessionProbe.status === 0 && existsSync(override), sessionProbe.stderr.trim());
	const sessionArgs = ["--import", resolver, "--import", pathToFileURL(join(copy, "packages/coding-agent/src/brand-env.ts")).href, "--input-type=module", "-e", sessionSource];
	const session = spawnSync(process.execPath, sessionArgs, { cwd: copy, env: { ...env, ZZBRAND_CODING_AGENT_DIR: override }, encoding: "utf8", timeout: 60000 });
	check("session path uses public override", session.status === 0 && session.stdout.includes(join(override, "sessions")) && existsSync(session.stdout.trim()), session.stderr.trim());
	check("inherited PI directory ignored", readdirSync(trap).length === 0);
	check("only brand config created in HOME", readdirSync(home).every((name) => name === brand.configDir));
} finally {
	rmSync(temp, { recursive: true, force: true });
}
process.exitCode = failed ? 1 : 0;
