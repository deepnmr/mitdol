// Session preparation failures must release the session name and its files.
import { execFileSync } from "node:child_process";
import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { BRAND } from "../../src/brand.generated.ts";
import { createSessionsFeature } from "../../src/layers/sessions.ts";
import { fixture, layer } from "./support/sec3c-host.ts";

describe("round 6 session preparation", () => {
	it("consumes and closes the token descriptor before claimDone", async () => {
		const test = fixture();
		const directory = join(test.dir, "opened", "worker");
		mkdirSync(directory, { recursive: true });
		const path = join(test.dir, "handoff");
		execFileSync("mkfifo", [path]);
		const fd = openSync(path, "r+");
		writeFileSync(fd, "private-pipe-token\n");
		vi.stubEnv(`${BRAND.envPrefix}_OPENED_SESSION`, directory);
		vi.stubEnv(`${BRAND.envPrefix}_OPENED_SESSION_TOKEN_FD`, String(fd));
		const feature = createSessionsFeature(test.host);
		try {
			feature.forLayer(layer).claimDone("genuine");
			expect(JSON.parse(readFileSync(join(directory, "claim.json"), "utf8"))).toMatchObject({
				token: "private-pipe-token",
				result: "genuine",
			});
			expect(() => fstatSync(fd)).toThrow();
			expect(process.env[`${BRAND.envPrefix}_OPENED_SESSION_TOKEN_FD`]).toBeUndefined();
		} finally {
			try {
				closeSync(fd);
			} catch {}
			await feature.dispose();
			test.cleanup();
		}
	});
	it("refuses an environment token when there is no token pipe", async () => {
		const test = fixture();
		vi.stubEnv(`${BRAND.envPrefix}_OPENED_SESSION`, join(test.dir, "opened", "worker"));
		vi.stubEnv(`${BRAND.envPrefix}_OPENED_SESSION_TOKEN`, "legacy-secret");
		vi.stubEnv(`${BRAND.envPrefix}_OPENED_SESSION_TOKEN_FD`, undefined);
		const feature = createSessionsFeature(test.host);
		try {
			expect(() => feature.forLayer(layer).claimDone("forged")).toThrow("not inside an opened session");
			expect(test.report).toHaveBeenCalledWith(
				expect.any(String),
				"LAYER_HANDLER_FAILED",
				"sessions:token",
				expect.anything(),
			);
		} finally {
			await feature.dispose();
			test.cleanup();
		}
	});
	it("refuses an unreadable token descriptor and reports the failed handoff", async () => {
		const test = fixture();
		vi.stubEnv(`${BRAND.envPrefix}_OPENED_SESSION`, join(test.dir, "opened", "worker"));
		vi.stubEnv(`${BRAND.envPrefix}_OPENED_SESSION_TOKEN_FD`, "2147483647");
		const feature = createSessionsFeature(test.host);
		try {
			expect(() => feature.forLayer(layer).claimDone("forged")).toThrow("not inside an opened session");
			expect(test.report).toHaveBeenCalledWith(
				expect.any(String),
				"LAYER_HANDLER_FAILED",
				"sessions:token",
				expect.anything(),
			);
		} finally {
			await feature.dispose();
			test.cleanup();
		}
	});
	it("cleans preparation files when spawn rejects an invalid cwd", async () => {
		const test = fixture();
		const feature = createSessionsFeature(test.host);
		try {
			await expect(
				feature.forLayer(layer).open({ name: "worker", prompt: "work", cwd: "bad\0cwd" }),
			).rejects.toThrow();
			expect(existsSync(join(test.dir, "opened", "worker"))).toBe(false);
			expect(existsSync(join(test.dir, "opened-tokens", "worker.token"))).toBe(false);
		} finally {
			await feature.dispose();
			test.cleanup();
		}
	});
	it("retains an error event when a later assistant record succeeds", async () => {
		const test = fixture();
		const feature = createSessionsFeature(test.host);
		try {
			const directory = join(test.dir, "opened", "worker");
			mkdirSync(directory, { recursive: true });
			writeFileSync(
				join(directory, "output.jsonl"),
				[
					{ type: "error", code: 1 },
					{
						type: "message_end",
						message: { role: "assistant", stopReason: "stop", content: [{ type: "text", text: "answer" }] },
					},
					{ type: "agent_end" },
				]
					.map((event) => JSON.stringify(event))
					.join("\n"),
			);
			test.ledger.add({
				id: "worker",
				kind: "session",
				layer: layer.name,
				title: "worker",
				state: "working",
				data: { name: "worker", pid: 2147483647, state: "working", cwd: test.dir, history: [] },
			});
			expect(feature.forLayer(layer).sync()[0]?.state).toBe("failed");
		} finally {
			await feature.dispose();
			test.cleanup();
		}
	});
});
