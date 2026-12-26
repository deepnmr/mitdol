import { execFileSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BRAND } from "../../src/brand.generated.ts";
import { processIsAlive } from "../../src/layers/ledger.ts";
import { createSessionsFeature, defaultSpawnTarget } from "../../src/layers/sessions.ts";
import { readySignal } from "./support/ready-signal.ts";
import { createWakeHost, layer, untilEvent } from "./support/wake-host.ts";

describe("detached opened sessions", () => {
	const cleanups: (() => Promise<void>)[] = [];
	afterEach(async () => {
		while (cleanups.length) await cleanups.pop()?.();
		vi.unstubAllEnvs();
	});
	async function setup() {
		const test = await createWakeHost();
		cleanups.push(() => test.dispose());
		const feature = createSessionsFeature(test.host, {
			spawnTarget: fileURLToPath(new URL("./support/opened-session-ready.mjs", import.meta.url)),
		});
		cleanups.push(() => feature.dispose());
		const api = feature.forLayer(layer);
		const events = new EventEmitter();
		api.onChange(() => events.emit("change"));
		async function open(name: string, prompt: string) {
			const ready = await readySignal();
			cleanups.push(() => ready.dispose());
			vi.stubEnv("TEST_READY_PORT", String(ready.port));
			const row = await api.open({ name, prompt, cwd: test.dir, model: { provider: "faux", id: "test" } });
			const dir = join(test.dir, "opened", name);
			await ready.received;
			cleanups.push(async () => {
				if (row.pid && processIsAlive(row.pid)) {
					// The feature itself reports the end of the process it started: wait for that report, not for
					// a file event (a watch armed just before the kill can miss it).
					const gone = untilEvent(events, "change", () => (api.get(name)?.state !== "working" ? true : undefined));
					process.kill(-row.pid, "SIGKILL");
					await gone;
				}
			});
			return { row, dir, finish: () => ready.send("finish") };
		}
		return { ...test, feature, api, events, open };
	}
	it("resolves the real default entry in this checkout", () => {
		expect(existsSync(defaultSpawnTarget())).toBe(true);
	});
	it("keeps the token out of startup snapshots, env and process inspection while genuine claimDone works", async () => {
		const test = await setup();
		const inspected = await readySignal();
		cleanups.push(() => inspected.dispose());
		vi.stubEnv("TEST_INSPECTION_PORT", String(inspected.port));
		const { dir, finish } = await test.open("inspection", "inspect");
		finish();
		expect(await inspected.received).toBe("inspected");
		// The child's completion acknowledges both writes, independent of filesystem watcher startup.
		test.api.sync();
		expect(test.api.get("inspection")?.state).toBe("done-claimed");
		expect(JSON.parse(readFileSync(join(dir, "inspection.json"), "utf8"))).toEqual({
			startupContainsToken: false,
			envContainsToken: false,
			psContainsToken: false,
			tokenInEnvironment: false,
			descriptorClosed: true,
		});
		expect(test.api.get("inspection")?.result).toBe("inspected");
	});
	it("tracks done claims, closed answers and errors without removing rows", async () => {
		const test = await setup();
		for (const [name, state, result] of [
			["claim", "done-claimed", "claimed result"],
			["closed", "closed", "final result"],
			["failed", "failed", undefined],
		] as const) {
			const { finish } = await test.open(name, name);
			expect(test.api.get(name)?.state).toBe("working");
			const changed = untilEvent(test.events, "change", () =>
				test.api.get(name)?.state === state ? true : undefined,
			);
			finish();
			await changed;
			expect(test.api.get(name)?.result).toBe(result);
			expect(test.api.get(name)?.history.map((entry) => entry.state)).toEqual(["working", state]);
		}
		expect(test.api.sync()).toHaveLength(3);
	});
	it("survives dispose and reload, then records a killed process as lost", async () => {
		const test = await setup();
		const { row } = await test.open("survivor", "hold");
		await test.feature.dispose();
		expect(processIsAlive(row.pid!)).toBe(true);
		test.reloadLedger();
		const resumed = createSessionsFeature(test.host);
		cleanups.push(() => resumed.dispose());
		resumed.start();
		const api = resumed.forLayer(layer);
		expect(api.get("survivor")?.state).toBe("working");
		const events = new EventEmitter();
		api.onChange(() => events.emit("change"));
		const gone = untilEvent(test.events, "change", () => (!processIsAlive(row.pid!) ? true : undefined));
		process.kill(-row.pid!, "SIGKILL");
		await gone;
		api.sync();
		expect(api.get("survivor")?.state).toBe("lost");
		expect(api.sync()).toHaveLength(1);
	});
	it("validates names and accepts a done claim only with the session's own token", async () => {
		const test = await setup();
		await expect(test.api.open({ name: "../bad", cwd: test.dir, prompt: "x" })).rejects.toThrow();
		expect(() => test.api.claimDone("result")).toThrow();
		const { dir } = await test.open("claimant", "hold");
		await expect(test.api.open({ name: "claimant", cwd: test.dir, prompt: "x" })).rejects.toThrow();
		// A process that only knows the folder: it has no token, or a made-up one.
		vi.stubEnv(`${BRAND.envPrefix}_OPENED_SESSION`, dir);
		expect(() => test.api.claimDone("forged result")).toThrow();
		const handoff = join(test.dir, "handoff");
		execFileSync("mkfifo", [handoff]);
		const pipe = () => {
			const fd = openSync(handoff, "r+");
			writeFileSync(fd, "made-up-token\n");
			return fd;
		};
		vi.stubEnv(`${BRAND.envPrefix}_OPENED_SESSION_TOKEN_FD`, String(pipe()));
		const forged = createSessionsFeature(test.host);
		forged.forLayer(layer).claimDone("forged result");
		expect(existsSync(join(dir, "claim.json"))).toBe(true);
		const claimant = test.api.sync().find((row) => row.name === "claimant");
		expect(claimant?.state).toBe("working");
		expect(claimant?.result).toBeUndefined();
		// A folder that is not one of this engine's opened-session folders is refused outright.
		vi.stubEnv(`${BRAND.envPrefix}_OPENED_SESSION`, test.dir);
		vi.stubEnv(`${BRAND.envPrefix}_OPENED_SESSION_TOKEN_FD`, String(pipe()));
		const elsewhere = createSessionsFeature(test.host);
		expect(() => elsewhere.forLayer(layer).claimDone("elsewhere")).toThrow("not one of this engine's");
	});
	it("ignores a claim file without the token: the session is not marked as done", async () => {
		const test = await setup();
		const { dir, row, finish } = await test.open("forger", "forged-claim");
		const gone = untilEvent(test.events, "change", () =>
			test.api.get("forger")?.state !== "working" ? true : undefined,
		);
		finish();
		await gone;
		expect(existsSync(join(dir, "claim.json"))).toBe(true);
		expect(processIsAlive(row.pid!)).toBe(false);
		expect(test.api.get("forger")?.state).not.toBe("done-claimed");
		expect(test.api.get("forger")?.result).toBeUndefined();
	});
});
