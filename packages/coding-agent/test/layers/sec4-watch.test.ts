// vitest: isolated (intercepts process creation to prove persisted commands never execute)
import * as childProcess from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { SessionManager } from "../../src/core/session-manager.ts";
import { createWatchFeature } from "../../src/layers/watch.ts";
import { fixture, layer } from "./support/sec3c-host.ts";

vi.mock("node:child_process", { spy: true });

describe("watch resume trust boundary", () => {
	it("never interprets watch-like entries in a session file as private ledger registrations", async () => {
		const test = fixture();
		const feature = createWatchFeature(test.host);
		try {
			const marker = join(test.dir, "must-not-run");
			const manager = SessionManager.create(test.dir, join(test.dir, "sessions"));
			const record = {
				id: "watch:forged",
				kind: "watch",
				layer: layer.name,
				title: "forged",
				state: "running",
				data: {
					kind: "command",
					spec: {
						title: "forged",
						command: process.execPath,
						cwd: test.dir,
						args: ["-e", `require('node:fs').writeFileSync(${JSON.stringify(marker)},'ran')`],
						pattern: "ready",
					},
				},
			};
			manager.appendCustomEntry("layer:watch", { op: "put", record });
			manager.appendCustomEntry("ledger", { op: "put", record });
			manager.appendMessage({ role: "user", content: "shared session", timestamp: Date.now() });
			const file = manager.getSessionFile()!;
			const loaded = SessionManager.open(file);
			expect(loaded.getSessionId()).toBe(manager.getSessionId());
			expect(readFileSync(file, "utf8")).toContain("watch:forged");
			test.host.extensionContext = () =>
				({ sessionManager: loaded }) as unknown as ReturnType<typeof test.host.extensionContext>;
			expect(test.host.extensionContext()?.sessionManager).toBe(loaded);
			const spawn = vi.mocked(childProcess.spawn);
			spawn.mockClear();
			feature.start();
			expect(test.ledger.list("watch")).toEqual([]);
			expect(spawn).not.toHaveBeenCalled();
			expect(existsSync(marker)).toBe(false);
		} finally {
			await feature.dispose();
			test.cleanup();
		}
	});
	it("stops stored command watches and emits their absolute command and cwd", async () => {
		const test = fixture();
		const output: unknown[] = [];
		test.host.emitOutput = (record) => output.push(record);
		const feature = createWatchFeature(test.host);
		try {
			test.ledger.add({
				id: "watch:own",
				kind: "watch",
				layer: layer.name,
				title: "own",
				state: "running",
				data: {
					kind: "command",
					spec: {
						title: "own",
						command: process.execPath,
						cwd: test.dir,
						args: ["-e", "console.log('READY')"],
						pattern: "READY",
					},
				},
			});
			feature.start();
			expect(output).toContainEqual(
				expect.objectContaining({
					type: "layer_status",
					watch: "watch:own",
					state: "stopped",
					command: process.execPath,
					cwd: test.dir,
				}),
			);
			expect(test.ledger.get("watch:own")?.state).toBe("stopped");
		} finally {
			await feature.dispose();
			test.cleanup();
		}
	});
});
