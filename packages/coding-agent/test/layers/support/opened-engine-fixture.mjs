// A tiny offline engine process controlled by files, never by test sleeps.
import { closeSync, existsSync, readFileSync, renameSync, watch, writeFileSync } from "node:fs";
import { join } from "node:path";
const BRAND = JSON.parse(readFileSync(new URL("../../../../../brand.json", import.meta.url), "utf8"));
const directory = process.env[`${BRAND.envPrefix}_OPENED_SESSION`];
const tokenFd = Number(process.env[`${BRAND.envPrefix}_OPENED_SESSION_TOKEN_FD`]);
const token = readFileSync(tokenFd, "utf8").trimEnd();
closeSync(tokenFd);
const mode = readFileSync(0, "utf8");
if (!directory) throw new Error("missing registry");
const gate = join(directory, "finish");
const watcher = watch(directory, () => {
	if (!existsSync(gate)) return;
	watcher.close();
	if (mode === "claim" || mode === "forged-claim") {
		writeFileSync(join(directory, "claim.tmp"), JSON.stringify({ state: "done-claimed", result: "claimed result", ...(mode === "claim" ? { token } : {}), at: new Date().toISOString() }));
		renameSync(join(directory, "claim.tmp"), join(directory, "claim.json"));
	} else if (mode === "closed") {
		console.log(JSON.stringify({ type: "message_end", message: { role: "assistant", stopReason: "stop", content: [{ type: "text", text: "final result" }] } }));
		// The engine's JSON output ends a finished run with this record; a run without it was cut off.
		console.log(JSON.stringify({ type: "agent_end" }));
	} else if (mode === "failed") {
		console.log(JSON.stringify({ type: "error", code: 1 }));
		process.exitCode = 1;
	}
});
writeFileSync(join(directory, "ready"), String(process.pid));
