// Wake receipts, inbox ownership, outside-text labelling and the pending signal quota.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, watch, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createWakeFeature, deliverWake, outsideText, runWake, wakeInboxDir } from "../../src/layers/wake.ts";
import { fixture } from "./support/sec3c-host.ts";

describe("round 5 wake receipts and ownership", () => {
	it("reports success only for an exact accepted or duplicate receipt", async () => {
		const dir = mkdtempSync(join(tmpdir(), "sec5r-wake-"));
		const folder = wakeInboxDir(dir, "session");
		mkdirSync(folder, { recursive: true });
		writeFileSync(join(folder, "owner.json"), JSON.stringify({ pid: process.pid }));
		vi.stubEnv("PI_CODING_AGENT_DIR", dir);
		vi.spyOn(console, "log").mockImplementation(() => {});
		vi.spyOn(console, "error").mockImplementation(() => {});
		// Stands in for the session: answers every signal with a text that is not a known receipt.
		const answerer = watch(folder, (_event, name) => {
			if (typeof name === "string" && name.endsWith(".signal"))
				writeFileSync(join(folder, `${name}.answer`), "accepted-ish");
		});
		try {
			expect(await runWake(["session", "--source", "mail", "--id", "one", "--text", "x"])).toBe(1);
		} finally {
			answerer.close();
			rmSync(dir, { recursive: true, force: true });
		}
	});
	it("leaves an inbox another live process owns untouched", async () => {
		const test = fixture();
		const feature = createWakeFeature(test.host);
		const folder = wakeInboxDir(test.dir, "test-session");
		try {
			feature.start();
			await feature.dispose();
			const other = JSON.stringify({ pid: process.ppid });
			writeFileSync(join(folder, "owner.json"), other);
			feature.start();
			await feature.dispose();
			expect(readFileSync(join(folder, "owner.json"), "utf8")).toBe(other);
			expect(test.report).toHaveBeenCalledWith(
				expect.any(String),
				"LAYER_CONFLICT",
				"wake:owner",
				expect.any(String),
			);
		} finally {
			await feature.dispose();
			test.cleanup();
		}
	});
});

describe("round 5 wake capacity", () => {
	it("labels all external wake text and removes invisible Unicode", () => {
		const test = fixture();
		try {
			let content = "";
			test.host.pi.sendMessage = (message) => {
				content = typeof message.content === "string" ? message.content : "";
			};
			deliverWake(test.host, "layer_wake", "outside\u202e\u200b\ufeff", {});
			expect(content).toBe("outside\u202e\u200b\ufeff");
			expect(outsideText("hello\u2028\u2066")).toBe("hello");
		} finally {
			test.cleanup();
		}
	});
	it("makes room for pending signals when old receipts fill the spool", async () => {
		const dir = mkdtempSync(join(tmpdir(), "sec5r-wake-"));
		try {
			vi.stubEnv("PI_CODING_AGENT_DIR", dir);
			vi.spyOn(console, "log").mockImplementation(() => {});
			vi.spyOn(console, "error").mockImplementation(() => {});
			const folder = wakeInboxDir(dir, "session");
			mkdirSync(folder, { recursive: true });
			for (let index = 0; index < 1024; index++) writeFileSync(join(folder, `${index}.signal.answer`), "accepted");
			expect(await runWake(["session", "--source", "mail", "--id", "new", "--text", "hello"])).toBe(0);
			expect(readdirSync(folder).filter((name) => name.endsWith(".signal"))).toHaveLength(1);
			expect(readdirSync(folder).filter((name) => name.endsWith(".answer"))).toHaveLength(1023);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
