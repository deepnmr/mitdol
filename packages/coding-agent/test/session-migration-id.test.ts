import { randomUUID } from "crypto";
import { expect, it, vi } from "vitest";
import { migrateSessionEntries, parseSessionEntries } from "../src/core/session-manager.ts";

vi.mock("crypto", async (importOriginal) => {
	const crypto = await importOriginal<typeof import("crypto")>();
	return { ...crypto, randomUUID: vi.fn(crypto.randomUUID) };
});

it("retries a repeated eight-character ID when migrating a v1 session", () => {
	const entries = parseSessionEntries(
		[
			'{"type":"session","version":1,"id":"old"}',
			'{"type":"thinking_level_change","thinkingLevel":"low"}',
			'{"type":"thinking_level_change","thinkingLevel":"high"}',
		].join("\n"),
	);
	vi.mocked(randomUUID)
		.mockReturnValueOnce("12345678-0000-4000-8000-000000000001")
		.mockReturnValueOnce("12345678-0000-4000-8000-000000000002")
		.mockReturnValueOnce("abcdef01-0000-4000-8000-000000000003");
	migrateSessionEntries(entries);
	expect(entries.slice(1).map((entry) => entry.id)).toEqual(["12345678", "abcdef01"]);
	expect(entries[2]).toMatchObject({ parentId: "12345678" });
});
