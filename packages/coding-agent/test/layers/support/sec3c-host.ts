// A synchronous feature host with observable deliveries and ledger writes.
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Mock, vi } from "vitest";
import type { LayerContext, LayerSelf } from "../../../src/layers/api-types.ts";
import type { HostServices } from "../../../src/layers/host-services.ts";
import { Ledger } from "../../../src/layers/ledger.ts";

export const layer: LayerSelf = { name: "security-test", version: "1.0.0", level: 1, dir: "/tmp", product: undefined };

/** What a test gets: the host, what it recorded, and the cleanup. */
export interface SecurityFixture {
	dir: string;
	host: HostServices;
	ledger: Ledger;
	events: EventEmitter;
	sendMessage: Mock<() => boolean>;
	report: Mock;
	cleanup: () => void;
}

export function fixture(): SecurityFixture {
	const dir = mkdtempSync(join(tmpdir(), "sec3c-"));
	const events = new EventEmitter();
	const ledger = new Ledger({
		file: join(dir, "ledger.jsonl"),
		id: "test-session",
		session: join(dir, "session.jsonl"),
	});
	const sendMessage = vi.fn(() => events.emit("message"));
	const report = vi.fn();
	const host = {
		pi: { sendMessage },
		agentDir: dir,
		ledger: () => ledger,
		isMounted: () => true,
		report,
		layerContext: () => ({ session: { id: () => "test-session" } }) as LayerContext,
		call: async (_layer: string, _where: string, callback: () => unknown) => callback(),
	} as unknown as HostServices;
	return {
		dir,
		host,
		ledger,
		events,
		sendMessage,
		report,
		cleanup: () => rmSync(dir, { recursive: true, force: true }),
	};
}

export function eventUntil(events: EventEmitter, event: string, ready: () => boolean): Promise<void> {
	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => {
			events.off(event, check);
			reject(new Error(`timeout: ${event}`));
		}, 5000);
		function check() {
			if (ready()) {
				clearTimeout(timer);
				events.off(event, check);
				resolve();
			}
		}
		events.on(event, check);
		check();
	});
}
