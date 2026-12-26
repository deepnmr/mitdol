// vitest: isolated (registers a known secret)
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { Ledger } from "../../src/layers/ledger.ts";
import { registerSecret } from "../../src/layers/secrets.ts";
import { createWatchFeature } from "../../src/layers/watch.ts";
import { eventUntil, fixture, layer } from "./support/sec3c-host.ts";

it("203-2 masks only the status copy and preserves cwd on replay and re-registration", async () => {
	const f = fixture();
	const key = "watch-path-0123456789";
	registerSecret(key);
	const cwd = join(f.dir, key);
	mkdirSync(cwd);
	const spec = {
		title: "cwd",
		command: process.execPath,
		args: ["-e", "console.log(process.cwd())"],
		cwd,
		pattern: "^/",
	};
	f.ledger.add({
		kind: "watch",
		id: "sample",
		layer: layer.name,
		title: "test",
		state: "running",
		data: { kind: "command", spec },
	});
	const file = join(f.dir, "ledger.jsonl");
	const replay = new Ledger({ file, id: "test-session", session: join(f.dir, "session.jsonl") });
	f.host.ledger = () => replay;
	const feature = createWatchFeature(f.host);
	let status: unknown;
	f.host.emitOutput = (r) => {
		status = r.cwd;
	};
	const texts: unknown[] = [];
	f.host.pi.sendMessage = (m) => {
		texts.push(m.content);
		f.events.emit("line");
	};
	try {
		feature.start();
		expect(String(status)).toContain("[redacted]");
		expect(readFileSync(file, "utf8")).toContain(cwd);
		expect(replay.get("sample")?.data).toMatchObject({ spec: { cwd } });
		feature.forLayer(layer).command(spec);
		await eventUntil(f.events, "line", () => texts.length > 0);
		expect(texts[0]).toBe(`cwd: ${cwd}`);
	} finally {
		await feature.dispose();
		f.cleanup();
	}
});
