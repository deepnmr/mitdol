// Round-three opened session lifecycle and prompt regressions.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { readLayerFlags } from "../../src/layers/discover.ts";
import { createSessionsFeature } from "../../src/layers/sessions.ts";
import { eventUntil, fixture, layer } from "./support/sec3c-host.ts";

describe("sec3c sessions", () => {
	it("stops reading layer flags at the option terminator", () => {
		expect(readLayerFlags(["--", "--layer=/untrusted", "--trust-layer"], "layer", "trust-layer")).toEqual({
			paths: [],
			trust: false,
		});
	});
	it("keeps live sessions working when their output folder is temporarily missing", async () => {
		const test = fixture();
		const feature = createSessionsFeature(test.host);
		const api = feature.forLayer(layer);
		const now = new Date().toISOString();
		test.ledger.add({
			id: "missing",
			kind: "session",
			layer: layer.name,
			title: "missing",
			state: "working",
			data: {
				name: "missing",
				cwd: test.dir,
				pid: process.pid,
				state: "working",
				history: [{ state: "working", at: now }],
			},
		});
		let changes = 0;
		api.onChange(() => {
			changes++;
		});
		try {
			expect(() => feature.start()).not.toThrow();
			expect(api.get("missing")?.state).toBe("working");
			mkdirSync(join(test.dir, "opened", "missing"), { recursive: true });
			writeFileSync(
				join(test.dir, "opened", "missing", "claim.json"),
				JSON.stringify({ result: "late", token: "late" }),
			);
			api.sync();
			api.sync();
			expect(api.get("missing")?.state).toBe("working");
			expect(changes).toBe(0);
		} finally {
			await feature.dispose();
			test.cleanup();
		}
	});
	it("passes the prompt through stdin without exposing it in argv", async () => {
		const test = fixture();
		const feature = createSessionsFeature(test.host, {
			spawnTarget: fileURLToPath(new URL("./support/sec3c-opened.mjs", import.meta.url)),
		});
		const api = feature.forLayer(layer);
		api.onChange(() => test.events.emit("session"));
		try {
			const done = eventUntil(
				test.events,
				"session",
				() => api.get("private")?.state !== undefined && api.get("private")?.state !== "working",
			);
			await api.open({ name: "private", cwd: test.dir, prompt: "--layer=/secret-prompt" });
			await done;
			expect(api.get("private")?.state).toBe("closed");
			const result = JSON.parse(api.get("private")!.result!);
			expect(result.prompt).toBe("--layer=/secret-prompt");
			expect(result.argv.at(-1)).toBe("--");
			expect(result.argv).not.toContain("--layer=/secret-prompt");
		} finally {
			await feature.dispose();
			test.cleanup();
		}
	});
});
