// One undeletable spool item cannot stop delivery of other wake signals.
// vitest: isolated (filesystem removal is mocked for a deterministic failure)
import * as fs from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createWakeFeature, wakeInboxDir } from "../../src/layers/wake.ts";
import { eventUntil, fixture, layer } from "./support/sec3c-host.ts";

vi.mock("node:fs", async (original) => {
	const actual = await original<typeof fs>();
	return { ...actual, rmSync: vi.fn(actual.rmSync) };
});

describe("round 5 wake cleanup", () => {
	it("continues after one oversized signal cannot be removed", async () => {
		const test = fixture();
		const feature = createWakeFeature(test.host);
		const folder = wakeInboxDir(test.dir, "test-session");
		feature.forLayer(layer).registerSource("mail", () => "accepted");
		feature.start();
		await feature.dispose();
		const bad = join(folder, `${"a".repeat(201)}.signal`);
		fs.writeFileSync(bad, "bad");
		fs.writeFileSync(join(folder, "z.signal"), JSON.stringify({ source: "mail", id: "one", text: "hello" }));
		const remove = vi.mocked(fs.rmSync).getMockImplementation()!;
		vi.mocked(fs.rmSync).mockImplementation((path, options) => {
			if (path === bad) throw new Error("cannot remove item");
			return remove(path, options);
		});
		try {
			const done = eventUntil(test.events, "message", () => test.sendMessage.mock.calls.length === 1);
			feature.start();
			await done;
			expect(test.sendMessage).toHaveBeenCalledOnce();
		} finally {
			await feature.dispose();
			vi.mocked(fs.rmSync).mockImplementation(remove);
			test.cleanup();
		}
	});
});
