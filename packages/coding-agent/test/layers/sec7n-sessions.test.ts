// Layer folders passed on to an opened session keep meaning the parent's folders.
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { createSessionsFeature } from "../../src/layers/sessions.ts";
import { eventUntil, fixture, layer } from "./support/sec3c-host.ts";

it("185-3 resolves relative layer flags against the parent before starting in another folder", async () => {
	const test = fixture();
	const root = realpathSync(mkdtempSync(join(tmpdir(), "sec7n-sessions-")));
	const parent = join(root, "parent");
	const chosen = join(root, "chosen");
	for (const folder of [parent, chosen]) mkdirSync(join(folder, "layer"), { recursive: true });
	const target = join(root, "record.mjs");
	writeFileSync(
		target,
		'import { writeFileSync } from "node:fs"; writeFileSync("started.json", JSON.stringify({ cwd: process.cwd(), args: process.argv.slice(2) }));',
	);
	const feature = createSessionsFeature(test.host, { spawnTarget: target });
	const original = process.cwd();
	try {
		vi.stubGlobal("process", {
			...process,
			argv: [process.execPath, "engine", "--layer", "./layer", "--layer", "../parent/other", "--trust-layer"],
		});
		const api = feature.forLayer(layer);
		api.onChange(() => {
			test.events.emit("change");
		});
		process.chdir(parent);
		await api.open({ name: "worker", cwd: chosen, prompt: "work" });
		await eventUntil(test.events, "change", () => api.get("worker")?.state !== "working");
		const started = JSON.parse(readFileSync(join(chosen, "started.json"), "utf8"));
		expect(started.cwd).toBe(chosen);
		const { args } = started;
		expect(args.slice(args.indexOf("--layer"))).toEqual([
			"--layer",
			`${join(parent, "layer")}:${join(parent, "other")}`,
			"--trust-layer",
			"--",
		]);
	} finally {
		process.chdir(original);
		await feature.dispose();
		vi.unstubAllGlobals();
		test.cleanup();
		rmSync(root, { recursive: true, force: true });
	}
});
