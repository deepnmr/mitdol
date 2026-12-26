// A controlled opened engine with explicit readiness and completion over one socket.
import { fstatSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { connect } from "node:net";
import { dirname, join } from "node:path";
import { createSessionsFeature } from "../../../src/layers/sessions.ts";

const startupEnvironment = JSON.stringify(process.env);
const brand = JSON.parse(readFileSync(new URL("../../../../../brand.json", import.meta.url), "utf8"));
const directory = process.env[`${brand.envPrefix}_OPENED_SESSION`];
const feature = createSessionsFeature({ agentDir: dirname(dirname(directory)), report: () => {} });
let descriptorClosed = false;
try { fstatSync(3); } catch { descriptorClosed = true; }
const claims = feature.forLayer({ name: "security-test" });
const mode = readFileSync(0, "utf8");
const socket = connect(Number(process.env.TEST_READY_PORT), "127.0.0.1");
socket.once("data", () => {
	if (mode === "claim" || mode === "forged-claim") {
		if (mode === "claim") claims.claimDone("claimed result");
		else {
			writeFileSync(join(directory, "claim.tmp"), JSON.stringify({ result: "claimed result" }));
			renameSync(join(directory, "claim.tmp"), join(directory, "claim.json"));
		}
	} else if (mode === "closed") {
		console.log(JSON.stringify({ type: "message_end", message: { role: "assistant", stopReason: "stop", content: [{ type: "text", text: "final result" }] } }));
		console.log(JSON.stringify({ type: "agent_end" }));
	} else if (mode === "failed") {
		console.log(JSON.stringify({ type: "error", code: 1 }));
		process.exitCode = 1;
	} else if (mode === "inspect") {
		claims.claimDone("inspected");
		const { token } = JSON.parse(readFileSync(join(directory, "claim.json"), "utf8"));
		const env = execFileSync("/usr/bin/env", { encoding: "utf8" });
		const ps = process.platform === "darwin" ? execFileSync("/bin/ps", ["eww", "-p", String(process.pid)], { encoding: "utf8" }) : "";
		writeFileSync(join(directory, "inspection.json"), JSON.stringify({ startupContainsToken: startupEnvironment.includes(token), envContainsToken: env.includes(token), psContainsToken: ps.includes(token), tokenInEnvironment: process.env[`${brand.envPrefix}_OPENED_SESSION_TOKEN`] !== undefined, descriptorClosed }));
		connect(Number(process.env.TEST_INSPECTION_PORT), "127.0.0.1").end("inspected\n");
		// Keep the controlled process alive until test cleanup, rather than racing its reap with a kill.
		return;
	}
	socket.end();
});
socket.write("ready\n");
