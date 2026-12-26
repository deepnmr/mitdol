// Files that are not signals, ambiguous signal names, and session ids that are paths.
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { ENV_AGENT_DIR } from "../../src/config.ts";
import { createWakeFeature, runWake, wakeInboxDir } from "../../src/layers/wake.ts";
import { eventUntil, fixture, layer } from "./support/sec3c-host.ts";

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
});

/** Delivers what \`fill\` puts into the inbox until the signal "good" arrived; returns the ids that were handled. */
async function drain(fill: (inbox: string, dir: string) => void, check: (inbox: string, ids: string[]) => void) {
	const test = fixture();
	const feature = createWakeFeature(test.host);
	const inbox = wakeInboxDir(test.dir, "test-session");
	const ids: string[] = [];
	try {
		// The first start creates and binds the inbox.
		feature.start();
		await feature.dispose();
		feature.forLayer(layer).registerSource("mail", (signal) => {
			ids.push(signal.id);
			test.events.emit("handled");
		});
		fill(inbox, test.dir);
		const done = eventUntil(test.events, "handled", () => ids.includes("good"));
		feature.start();
		await done;
		await feature.dispose();
		check(inbox, ids);
	} finally {
		await feature.dispose();
		test.cleanup();
	}
}
const signal = (id: string, source = "mail") => JSON.stringify({ source, id, text: "text" });

it("050-3 sets a link, a pipe and a folder in place of a signal aside and delivers the next one", async () => {
	await drain(
		(inbox, dir) => {
			writeFileSync(join(dir, "outside.json"), signal("linked"));
			symlinkSync(join(dir, "outside.json"), join(inbox, "1.signal"));
			execFileSync("mkfifo", [join(inbox, "2.signal")]);
			mkdirSync(join(inbox, "3.signal"));
			writeFileSync(join(inbox, "4.signal"), signal("good"));
		},
		(inbox, ids) => {
			expect(ids).toEqual(["good"]);
			const names = readdirSync(inbox);
			for (const index of [1, 2, 3]) expect(names).toContain(`${index}.signal.invalid`);
			expect(names.filter((name) => name.endsWith(".signal"))).toEqual([]);
			expect(readFileSync(join(inbox, "4.signal.answer"), "utf8")).toBe("accepted");
		},
	);
});

it("193-2 refuses a source or id with a colon, so no signal can take another one's key", async () => {
	await drain(
		(inbox) => {
			writeFileSync(join(inbox, "1.signal"), signal("good:delivering"));
			writeFileSync(join(inbox, "2.signal"), signal("good", "mail:x"));
			writeFileSync(join(inbox, "3.signal"), signal("x:good"));
			writeFileSync(join(inbox, "4.signal"), signal("good"));
		},
		(inbox, ids) => {
			expect(ids).toEqual(["good"]);
			expect(readFileSync(join(inbox, "4.signal.answer"), "utf8")).toBe("accepted");
			expect(readdirSync(inbox).filter((name) => name.endsWith(".invalid"))).toHaveLength(3);
		},
	);
	const test = fixture();
	try {
		vi.stubEnv(ENV_AGENT_DIR, test.dir);
		const errors = vi.spyOn(console, "error").mockImplementation(() => {});
		mkdirSync(wakeInboxDir(test.dir, "session"), { recursive: true });
		for (const [source, id] of [
			["mail", "good:delivering"],
			["mail:x", "good"],
		])
			expect(await runWake(["session", "--source", source!, "--id", id!, "--text", "x"])).toBe(1);
		expect(errors).toHaveBeenCalledTimes(2);
		expect(readdirSync(wakeInboxDir(test.dir, "session"))).toEqual([]);
		expect(() =>
			createWakeFeature(test.host)
				.forLayer(layer)
				.registerSource("mail:x", () => null),
		).toThrow("invalid wake source");
	} finally {
		test.cleanup();
	}
});

it("196-1 refuses a session id that is empty or a path, although the folder it names exists", async () => {
	const test = fixture();
	try {
		vi.stubEnv(ENV_AGENT_DIR, test.dir);
		const errors = vi.spyOn(console, "error").mockImplementation(() => {});
		mkdirSync(join(test.dir, "wake", "session", "nested"), { recursive: true });
		mkdirSync(join(test.dir, "other"));
		const tree = () => readdirSync(test.dir, { recursive: true }).sort();
		const before = tree();
		for (const id of ["", ".", "..", "../other", "session/nested", "session/..", "..\\other", test.dir]) {
			expect(await runWake([id, "--source", "mail", "--id", "one", "--text", "x"]), id).toBe(1);
			expect(errors).toHaveBeenLastCalledWith("invalid session id");
		}
		expect(tree()).toEqual(before);
	} finally {
		test.cleanup();
	}
});
