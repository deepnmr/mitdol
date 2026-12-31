import {
	lstatSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	realpathSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CURRENT_SESSION_VERSION, SessionManager } from "../../src/core/session-manager.ts";
import { replaceFileFs } from "../../src/utils/replace-file.ts";

describe("rewriting a session file of an old version", () => {
	let dir: string;
	let file: string;
	// Version 1 sessions have no entry ids; opening one rewrites the file.
	const content = [
		{ type: "session", id: "old-session", timestamp: "2025-01-01T00:00:00Z", cwd: "/tmp" },
		{
			type: "message",
			timestamp: "2025-01-01T00:00:01Z",
			message: { role: "user", content: "first question", timestamp: 1 },
		},
		{
			type: "message",
			timestamp: "2025-01-01T00:00:02Z",
			message: { role: "user", content: "second question", timestamp: 2 },
		},
	]
		.map((entry) => `${JSON.stringify(entry)}\n`)
		.join("");

	beforeEach(() => {
		dir = realpathSync(mkdtempSync(join(tmpdir(), "session-rewrite-")));
		file = join(dir, "old.jsonl");
		writeFileSync(file, content, { mode: 0o600 });
	});
	afterEach(() => {
		vi.restoreAllMocks();
		rmSync(dir, { recursive: true, force: true });
	});

	it("keeps the whole conversation when the disk fills up in between", () => {
		const write = replaceFileFs.writeFileSync;
		let writes = 0;
		vi.spyOn(replaceFileFs, "writeFileSync").mockImplementation((...args) => {
			if (++writes === 2) throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
			write(...args);
		});

		expect(() => SessionManager.open(file)).toThrow("ENOSPC");

		expect(readFileSync(file, "utf8")).toBe(content);
		expect(readdirSync(dir)).toEqual(["old.jsonl"]);
	});

	it.skipIf(process.platform === "win32")("rewrites the file behind the user's own link and keeps the link", () => {
		const link = join(dir, "link.jsonl");
		symlinkSync(file, link);

		SessionManager.open(link);

		expect(lstatSync(link).isSymbolicLink()).toBe(true);
		const lines = readFileSync(file, "utf8").trim().split("\n");
		expect(JSON.parse(lines[0])).toMatchObject({ id: "old-session", version: CURRENT_SESSION_VERSION });
		expect(lines).toHaveLength(3);
		expect(readdirSync(dir).sort()).toEqual(["link.jsonl", "old.jsonl"]);
	});
});
