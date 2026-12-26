// Runs checklist items (docs/CHECKLIST.md) and writes one evidence file per item.
// Usage: node scripts/checklist/run.mjs <ID>... | <section letter>... | all   [--list]
// Evidence: $CHECKLIST_EVIDENCE_DIR/<ID>.txt (default <repo>/.evidence/), first line PASS or FAIL.
// Exit code 0 only when every requested item passed.
// Items execute the developer's trusted working tree; this runner is not a foreign-code sandbox.

import { statSync, writeFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { isAbsolute, join } from "node:path";
import { ITEMS } from "./items.mjs";
import { cleanup, evidenceDir } from "./lib.mjs";

const requested = process.argv.slice(2).filter((argument) => !argument.startsWith("--"));
const ids = Object.keys(ITEMS);
if (process.argv.includes("--list")) {
	for (const id of ids) console.log(`${id}\t${ITEMS[id].title}`);
	process.exit(0);
}
const selected = requested.includes("all")
	? ids
	: ids.filter((id) => requested.includes(id) || requested.includes(id.replace(/\d+$/, "")));
const unknown = requested.filter((name) => name !== "all" && !ids.some((id) => id === name || id.replace(/\d+$/, "") === name));
if (selected.length === 0 || unknown.length > 0) {
	console.error(`Unknown or missing item: ${unknown.join(", ") || "(none given)"}. Use --list.`);
	process.exit(2);
}

// Items start the engine and write under HOME: they run in a throwaway home only, never in the user's own.
const realHome = statSync(userInfo().homedir);
const sameHome = (path) => { const stat = statSync(path); return stat.dev === realHome.dev && stat.ino === realHome.ino; };
if (process.getuid?.() === 0 || !process.env.HOME || !isAbsolute(process.env.HOME) || sameHome(process.env.HOME) || sameHome(homedir())) {
	console.error("Refusing to run: HOME is the user's real home. Run the checklist with a throwaway HOME.");
	process.exit(2);
}

const directory = evidenceDir();
let failed = 0;
for (const id of selected) {
	const item = ITEMS[id];
	const started = new Date();
	let result;
	try {
		result = await item.run();
	} catch (error) {
		// A check that throws did not prove anything: it counts as a failure, with the error as evidence.
		result = { pass: false, lines: [`check threw: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`] };
	}
	const word = result.pass ? "PASS" : "FAIL";
	if (!result.pass) failed++;
	const text = [
		word,
		`item: ${id} ${item.title}`,
		`command: npm run checklist -- ${id}`,
		`started: ${started.toISOString()}  finished: ${new Date().toISOString()}`,
		`engine: ${process.env.CHECKLIST_ENGINE_ENTRY ?? "source checkout"}`,
		"",
		...result.lines,
		"",
	].join("\n");
	writeFileSync(join(directory, `${id}.txt`), text);
	console.log(`${word} ${id} ${item.title}`);
	if (!result.pass) console.log(result.lines.filter((line) => line.startsWith("FAIL") || line.startsWith("check threw")).slice(0, 6).join("\n"));
}
cleanup();
console.log(`${selected.length - failed}/${selected.length} passed; evidence in ${directory}`);
process.exit(failed === 0 ? 0 : 1);
