// Detached sessions: real descriptors, exit records and post-spawn cleanup.
import { ChildProcess } from "node:child_process";
import { once } from "node:events";
import { closeSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { BRAND } from "../../src/brand.generated.ts";
import { createSessionsFeature } from "../../src/layers/sessions.ts";
import { fixture, layer } from "./support/sec3c-host.ts";

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
});
it("183-1 leaves unrelated regular descriptors open at the same position", async () => {
	const f = fixture();
	const path = join(f.dir, "ordinary");
	writeFileSync(path, "ordinary\n");
	const fd = openSync(path, "r");
	vi.stubEnv(`${BRAND.envPrefix}_OPENED_SESSION`, f.dir);
	vi.stubEnv(`${BRAND.envPrefix}_OPENED_SESSION_TOKEN_FD`, String(fd));
	const feature = createSessionsFeature(f.host);
	try {
		expect(f.report).toHaveBeenCalledWith(expect.anything(), expect.anything(), "sessions:token", expect.anything());
		const b = Buffer.alloc(1);
		readSync(fd, b);
		expect(b.toString()).toBe("o");
	} finally {
		try {
			closeSync(fd);
		} catch {}
		await feature.dispose();
		f.cleanup();
	}
});
it.each(["184-1", "186-2"])("%s publishes exit safely with the first usable session id", async (id) => {
	const f = fixture();
	const feature = createSessionsFeature(f.host);
	try {
		const folder = join(f.dir, "opened", "worker");
		mkdirSync(folder, { recursive: true });
		const victim = join(f.dir, "original");
		writeFileSync(victim, "keep");
		const exit = join(folder, "exit.json");
		symlinkSync(victim, exit);
		writeFileSync(
			join(folder, "output.jsonl"),
			["--trust-layer", "bad-", "good-id"].map((id) => JSON.stringify({ type: "session", id })).join("\n"),
		);
		f.ledger.add({
			kind: "session",
			id: "worker",
			layer: layer.name,
			state: "working",
			title: "worker",
			data: { name: "worker", cwd: f.dir, pid: 2147483647, state: "working", history: [] },
		});
		const row = feature.forLayer(layer).sync()[0];
		if (id === "186-2") expect(row.sessionId).toBe("good-id");
		else {
			expect(readFileSync(victim, "utf8")).toBe("keep");
			expect(lstatSync(exit).isFile()).toBe(true);
			expect(JSON.parse(readFileSync(exit, "utf8")).state).toBe(row.state);
		}
	} finally {
		await feature.dispose();
		f.cleanup();
	}
});
it.each(["185-1", "185-2"])("%s cleans up a failed open and allows stale token replacement", async (id) => {
	const f = fixture();
	const target = join(f.dir, "child.mjs");
	writeFileSync(target, "setInterval(()=>{},60000)");
	const feature = createSessionsFeature(f.host, { spawnTarget: target });
	const token = join(f.dir, "opened-tokens", "worker.token");
	mkdirSync(join(f.dir, "opened-tokens"));
	if (id === "185-2") writeFileSync(token, "old");
	let child: ChildProcess | undefined;
	let exit: Promise<unknown> | undefined;
	const original = ChildProcess.prototype.emit;
	vi.spyOn(ChildProcess.prototype, "emit").mockImplementation(function (
		this: ChildProcess,
		event: string | symbol,
		...args: unknown[]
	) {
		if (event === "spawn" && this.spawnargs.includes(target)) {
			child = this;
			exit = once(this, "exit", { signal: AbortSignal.timeout(3000) });
		}
		return Reflect.apply(original, this, [event, ...args]);
	});
	try {
		if (id === "185-1")
			vi.spyOn(f.ledger, "add").mockImplementation(() => {
				throw Error("ledger failure");
			});
		const open = feature.forLayer(layer).open({ name: "worker", prompt: "hello", cwd: f.dir });
		if (id === "185-1") {
			await expect(open).rejects.toThrow("ledger failure");
			expect(child).toBeDefined();
			await exit;
			expect(child?.signalCode).toBe("SIGKILL");
		} else {
			await open;
			expect(readFileSync(token, "utf8")).toMatch(/^[0-9a-f]{64}$/);
		}
	} finally {
		if (child && child.exitCode === null && !child.signalCode) {
			child.kill("SIGKILL");
			await once(child, "exit");
		}
		await feature.dispose();
		f.cleanup();
	}
});
