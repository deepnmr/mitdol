// Session reconciliation derives terminal states from durable output and authenticated claims.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, openSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BRAND } from "../../src/brand.generated.ts";
import type { LayerOpenedSession } from "../../src/layers/api-types.ts";
import { createSessionsFeature, defaultSpawnTarget } from "../../src/layers/sessions.ts";
import { createWakeHost, layer, untilEvent } from "./support/wake-host.ts";

describe("durable session reconciliation", () => {
	const cleanups: (() => Promise<void>)[] = [];
	afterEach(async () => {
		while (cleanups.length) await cleanups.pop()!();
		vi.unstubAllEnvs();
		vi.unstubAllGlobals();
	});
	async function setup() {
		const test = await createWakeHost();
		cleanups.push(() => test.dispose());
		const feature = createSessionsFeature(test.host);
		cleanups.push(() => feature.dispose());
		function row(name: string, output: string, pid = 2147483647) {
			const directory = join(test.dir, "opened", name);
			mkdirSync(directory, { recursive: true });
			writeFileSync(join(directory, "output.jsonl"), output);
			const data: LayerOpenedSession = {
				name,
				pid,
				sessionId: undefined,
				cwd: test.dir,
				model: undefined,
				state: "working",
				result: undefined,
				history: [{ state: "working", at: new Date().toISOString() }],
			};
			test.host.ledger().add({ id: name, kind: "session", layer: layer.name, title: name, state: "working", data });
			return directory;
		}
		return { ...test, feature, api: feature.forLayer(layer), row };
	}
	it("derives closed, failed and lost from complete and partial output", async () => {
		const test = await setup();
		const message = (stopReason: string, content: unknown = [{ type: "text", text: "answer" }]) =>
			JSON.stringify({ type: "message_end", message: { role: "assistant", stopReason, content } });
		test.row(
			"closed",
			`${JSON.stringify({ type: "session", id: "saved-id" })}\n${message("stop")}\n${JSON.stringify({ type: "agent_end" })}\n`,
		);
		test.row("error", `${JSON.stringify({ type: "error", code: 9 })}\n`);
		test.row("aborted", `${message("aborted")}\n`);
		test.row("lost", "partial{");
		test.row("no-content", `${JSON.stringify({ type: "message_end", message: { role: "assistant" } })}\n`);
		test.row(
			"missing-text",
			`${message("stop", [{ type: "thinking" }, { type: "text" }])}\n${JSON.stringify({ type: "agent_end" })}\n`,
		);
		test.api.sync();
		expect(test.api.get("closed")).toMatchObject({ state: "closed", sessionId: "saved-id", result: "answer" });
		for (const name of ["error", "aborted"]) expect(test.api.get(name)?.state).toBe("failed");
		for (const name of ["lost", "no-content"]) expect(test.api.get(name)?.state).toBe("lost");
		expect(test.api.get("missing-text")).toMatchObject({ state: "closed", result: "" });
		expect(test.api.list()).toHaveLength(6);
	});
	it("ignores malformed claim shapes and accepts only matching tokens", async () => {
		const test = await setup();
		const directory = test.row("claim", "", process.pid);
		const tokenDir = join(test.dir, "opened-tokens");
		mkdirSync(tokenDir);
		writeFileSync(join(tokenDir, "claim.token"), createHash("sha256").update("correct-token").digest("hex"));
		for (const content of ["{", "null", "[]", '{"result":3}', '{"result":"wrong","token":3}']) {
			writeFileSync(join(directory, "claim.json"), content);
			test.api.sync();
			expect(test.api.get("claim")?.state).toBe("working");
			expect(test.api.get("claim")?.result).toBeUndefined();
		}
		vi.stubEnv(`${BRAND.envPrefix}_OPENED_SESSION`, directory);
		const handoff = join(test.dir, "handoff");
		execFileSync("mkfifo", [handoff]);
		const pipe = () => {
			const fd = openSync(handoff, "r+");
			writeFileSync(fd, "correct-token\n");
			return fd;
		};
		vi.stubEnv(`${BRAND.envPrefix}_OPENED_SESSION_TOKEN_FD`, String(pipe()));
		const claimant = createSessionsFeature(test.host).forLayer(layer);
		claimant.claimDone("verified");
		test.api.sync();
		expect(test.api.get("claim")).toMatchObject({ state: "done-claimed", result: "verified" });
		claimant.claimDone("updated");
		const history = test.api.get("claim")!.history;
		test.api.sync();
		expect(test.api.get("claim")).toMatchObject({ state: "done-claimed", result: "verified", history });
	});
	it("rejects preexisting folders and notifies only subscribed listeners", async () => {
		const test = await setup();
		mkdirSync(join(test.dir, "opened", "exists"), { recursive: true });
		await expect(test.api.open({ name: "exists", prompt: "x", cwd: test.dir })).rejects.toThrow("existing");
		const listener = vi.fn();
		const off = test.api.onChange(listener);
		off();
		test.row("dead", "");
		test.api.sync();
		expect(listener).not.toHaveBeenCalled();
		expect(test.api.get("absent")).toBeUndefined();
	});
	it("selects this engine's explicit CLI entry", () => {
		const entry = fileURLToPath(new URL("../../src/cli.ts", import.meta.url));
		vi.stubGlobal("process", { ...process, argv: [process.execPath, entry] });
		expect(defaultSpawnTarget()).toBe(entry);
	});
	it("records an unsuccessful detached exit and passes inherited layer flags", async () => {
		const test = await setup();
		vi.stubGlobal("process", {
			...process,
			argv: [process.execPath, "engine", "--layer", test.dir, "--trust-layer"],
		});
		const feature = createSessionsFeature(test.host, {
			spawnTarget: fileURLToPath(new URL("./support/more-opened-failure.ts", import.meta.url)),
		});
		cleanups.push(() => feature.dispose());
		const api = feature.forLayer(layer);
		const off = api.onChange(() => test.events.emit("opened-change"));
		await api.open({ name: "failure", cwd: test.dir, prompt: "exit" });
		await untilEvent(test.events, "opened-change", () => (api.get("failure")?.state === "failed" ? true : undefined));
		off();
		expect(api.get("failure")?.state).toBe("failed");
		expect(api.get("failure")?.result).toBeUndefined();
	});
});
