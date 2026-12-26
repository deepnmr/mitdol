import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, openSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { BRAND } from "../../src/brand.generated.ts";
import { createSessionsFeature } from "../../src/layers/sessions.ts";
import { fixture, layer } from "./support/sec3c-host.ts";

describe("opened session token handoff", () => {
	it("captures tokens once and removes them from child-process environments", async () => {
		const test = fixture();
		const directory = join(test.dir, "opened", "worker");
		mkdirSync(directory, { recursive: true });
		vi.stubEnv(`${BRAND.envPrefix}_OPENED_SESSION`, directory);
		const tokenFile = join(test.dir, "handoff");
		execFileSync("mkfifo", [tokenFile]);
		const pipe = () => {
			const fd = openSync(tokenFile, "r+");
			writeFileSync(fd, "private-token\n");
			return fd;
		};
		vi.stubEnv(`${BRAND.envPrefix}_OPENED_SESSION_TOKEN_FD`, String(pipe()));
		const feature = createSessionsFeature(test.host);
		try {
			expect(process.env[`${BRAND.envPrefix}_OPENED_SESSION_TOKEN`]).toBeUndefined();
			expect(process.env[`${BRAND.envPrefix}_OPENED_SESSION`]).toBeUndefined();
			feature.forLayer(layer).claimDone("done");
		} finally {
			await feature.dispose();
			test.cleanup();
		}
	});
	it("keeps live sessions working after malformed claims or missing output", async () => {
		const test = fixture();
		const directory = join(test.dir, "opened", "worker");
		mkdirSync(directory, { recursive: true });
		test.ledger.add({
			id: "worker",
			kind: "session",
			layer: layer.name,
			title: "worker",
			state: "working",
			data: { name: "worker", cwd: test.dir, pid: process.pid, state: "working", history: [] },
		});
		writeFileSync(join(directory, "claim.json"), "{");
		const feature = createSessionsFeature(test.host);
		try {
			expect(feature.forLayer(layer).sync()[0]?.state).toBe("working");
		} finally {
			await feature.dispose();
			test.cleanup();
		}
	});
	it("accepts only a raw token matching the stored digest, not the digest itself", async () => {
		const test = fixture();
		const directory = join(test.dir, "opened", "worker");
		mkdirSync(directory, { recursive: true });
		mkdirSync(join(test.dir, "opened-tokens"));
		const digest = createHash("sha256").update("raw-private-token").digest("hex");
		writeFileSync(join(test.dir, "opened-tokens", "worker.token"), digest);
		test.ledger.add({
			id: "worker",
			kind: "session",
			layer: layer.name,
			title: "worker",
			state: "working",
			data: { name: "worker", cwd: test.dir, pid: process.pid, state: "working", history: [] },
		});
		const feature = createSessionsFeature(test.host);
		try {
			writeFileSync(join(directory, "claim.json"), JSON.stringify({ result: "forged", token: digest }));
			expect(feature.forLayer(layer).sync()[0]?.state).toBe("working");
			writeFileSync(
				join(directory, "claim.json"),
				JSON.stringify({ result: "verified", token: "raw-private-token" }),
			);
			expect(feature.forLayer(layer).sync()[0]).toMatchObject({ state: "done-claimed", result: "verified" });
		} finally {
			await feature.dispose();
			test.cleanup();
		}
	});
});
