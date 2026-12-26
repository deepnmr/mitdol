// Read boundaries repair permissions even after storage construction.
// vitest: isolated (the secret set is module state)
import { chmodSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { ReadOnlyAuthStorage, readStoredCredential } from "../../src/core/auth-storage.ts";

it("checks a read-only file created after construction and checks every subsequent read", async () => {
	if (process.platform === "win32") return;
	const dir = mkdtempSync(join(tmpdir(), "late-auth-"));
	try {
		const path = join(dir, "auth.json");
		const store = new ReadOnlyAuthStorage(path);
		writeFileSync(path, JSON.stringify({ example: { type: "api_key", key: "example" } }), { mode: 0o644 });
		await store.read("example");
		expect(statSync(path).mode & 0o777).toBe(0o600);
		chmodSync(path, 0o644);
		await store.list();
		expect(statSync(path).mode & 0o777).toBe(0o600);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

it("repairs permissions before a one-off stored credential read", () => {
	if (process.platform === "win32") return;
	const dir = mkdtempSync(join(tmpdir(), "stored-auth-"));
	try {
		const path = join(dir, "auth.json");
		writeFileSync(path, JSON.stringify({ example: { type: "api_key", key: "example" } }), { mode: 0o644 });
		expect(readStoredCredential("example", path)).toEqual({ type: "api_key", key: "example" });
		expect(statSync(path).mode & 0o777).toBe(0o600);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
