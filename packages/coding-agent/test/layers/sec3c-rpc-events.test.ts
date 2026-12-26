// All RPC record types share the redacting writer, including retry events.
// vitest: isolated (the secret set is module state)
import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import type { AgentSessionEvent } from "../../src/core/agent-session.ts";
import { writeRawStdout } from "../../src/core/output-guard.ts";
import { registerSecret } from "../../src/layers/secrets.ts";
import { runRpcMode } from "../../src/modes/rpc/rpc-mode.ts";

vi.mock("../../src/core/output-guard.ts", () => ({
	writeRawStdout: vi.fn(),
	takeOverStdout: vi.fn(),
	flushRawStdout: vi.fn(),
	waitForRawStdoutBackpressure: vi.fn(),
}));

it("writes retry session events through the sole redacting RPC writer", async () => {
	const secret = "rpc-retry-canary-0123456789";
	registerSecret(secret);
	let emit: (event: AgentSessionEvent) => void = () => {};
	const event: AgentSessionEvent = { type: "auto_retry_end", success: false, attempt: 2, finalError: secret };
	const stop = new Error("stop before input attachment");
	const runtime = {
		session: {
			subscribe: (callback: typeof emit) => {
				emit = callback;
				return () => {};
			},
			agent: { subscribe: () => () => {} },
			bindExtensions: async () => {
				emit(event);
				throw stop;
			},
		},
		setRebindSession() {},
	};
	await expect(runRpcMode(runtime as never)).rejects.toBe(stop);
	expect(writeRawStdout).toHaveBeenCalledWith(`${JSON.stringify({ ...event, finalError: "[redacted]" })}\n`);
	expect(event.finalError).toBe(secret);
	const source = readFileSync(new URL("../../src/modes/rpc/rpc-mode.ts", import.meta.url), "utf8");
	expect(source.match(/writeRawStdout\(/g)).toHaveLength(1);
});
