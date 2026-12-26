import { existsSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { APP_NAME, CONFIG_DIR_NAME, ENGINE_NAME, PACKAGE_NAME } from "../../config.ts";
import {
	installTarball,
	readCurrent,
	readReleaseMetadata,
	releaseRoot,
	withReleaseLock,
	writePointer,
} from "./install.ts";

/** Consume the previous release once, leaving settings and sessions untouched. */
export async function runRollback(argv: string[]): Promise<number> {
	try {
		if (argv.length !== 0) throw new Error(`Usage: ${APP_NAME} rollback`);
		const root = releaseRoot(homedir(), CONFIG_DIR_NAME);
		withReleaseLock(root, () => {
			const current = readCurrent(root);
			const history = join(root, "previous-version");
			const previous = readReleaseMetadata(history)?.toString("utf8").trim();
			if (!current || previous === undefined) throw new Error("No previous release available");
			if (
				!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(previous) ||
				!existsSync(join(root, "releases", previous))
			) {
				throw new Error("Previous release is missing or invalid");
			}
			writePointer(root, previous);
			rmSync(history);
			console.log(`${ENGINE_NAME}: ${current} -> ${previous}`);
		});
		return 0;
	} catch (error) {
		console.error(error instanceof Error ? error.message : String(error));
		return 1;
	}
}

/** Update from the same local artifact format used by the installer. */
export async function runUpdate(argv: string[]): Promise<number> {
	try {
		if (argv.length !== 2 || argv[0] !== "--from" || !argv[1])
			throw new Error(`Usage: ${APP_NAME} update --from <tgz>`);
		const home = homedir();
		if (!isAbsolute(home)) throw new Error("Release home must be absolute");
		const version = await installTarball(
			argv[1],
			home,
			{
				// The installed command is the engine's own, whatever launcher started this process.
				command: ENGINE_NAME,
				configDir: CONFIG_DIR_NAME,
				packageName: PACKAGE_NAME,
			},
			"update",
		);
		console.log(`${ENGINE_NAME}: installed ${version}`);
		return 0;
	} catch (error) {
		console.error(error instanceof Error ? error.message : String(error));
		return 1;
	}
}
