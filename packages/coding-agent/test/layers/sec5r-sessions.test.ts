// Detached sessions must not split a canonical layer path into newly trusted paths.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createSessionsFeature } from "../../src/layers/sessions.ts";
import { fixture, layer } from "./support/sec3c-host.ts";

describe("round 5 inherited layer paths", () => {
	it("takes only the first valid output session id and integer exit codes", async () => {
		const test = fixture();
		const feature = createSessionsFeature(test.host);
		try {
			const directory = join(test.dir, "opened", "worker");
			mkdirSync(directory, { recursive: true });
			writeFileSync(
				join(directory, "output.jsonl"),
				[
					{ type: "session", id: "first-id" },
					{ type: "session", id: "../forged" },
					{ type: "message_end", message: { role: "assistant", content: [{ type: "text", text: "done" }] } },
					{ type: "agent_end", code: "forged" },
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
				data: { name: "worker", pid: 2147483647, cwd: test.dir, state: "working", history: [] },
			});
			const row = feature.forLayer(layer).sync()[0];
			expect(row?.sessionId).toBe("first-id");
			expect(row?.result).toBe("done");
		} finally {
			await feature.dispose();
			test.cleanup();
		}
	});
	it("refuses a relative layer path whose canonical parent contains the list delimiter", async () => {
		const test = fixture();
		const cwd = mkdtempSync(join(tmpdir(), `sec5r${delimiter}layers-`));
		const feature = createSessionsFeature(test.host, { spawnTarget: join(cwd, "missing.mjs") });
		try {
			vi.stubGlobal("process", {
				...process,
				argv: [process.execPath, "engine", "--layer", "relative-layer", "--trust-layer"],
			});
			const original = process.cwd();
			process.chdir(cwd);
			try {
				await expect(feature.forLayer(layer).open({ name: "worker", cwd, prompt: "work" })).rejects.toThrow(
					/pass an absolute --layer path/,
				);
			} finally {
				process.chdir(original);
			}
		} finally {
			await feature.dispose();
			vi.unstubAllGlobals();
			test.cleanup();
			rmSync(cwd, { recursive: true, force: true });
		}
	});
});
