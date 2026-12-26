import {
	chmodSync,
	linkSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	statSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { FileAuthStorageBackend, ReadOnlyAuthStorage, readStoredCredential } from "../../src/core/auth-storage.ts";
import { redactSecrets } from "../../src/layers/secrets.ts";

const dirs: string[] = [];
function fixture(): string {
	const dir = mkdtempSync(join(tmpdir(), "sec3-auth-"));
	dirs.push(dir);
	return join(dir, "auth.json");
}
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("round 3 credential storage", () => {
	it("leaves command-form keys unresolved in read-only storage", async () => {
		const path = fixture();
		const key = "sec3-command-private-key";
		writeFileSync(path, JSON.stringify({ trial: { type: "api_key", key: `!printf ${key}` } }));
		expect(await new ReadOnlyAuthStorage(path).read("trial")).toEqual({ type: "api_key", key: `!printf ${key}` });
		expect(redactSecrets(key)).toBe(key);
	});
	it("collects credentials from BOM-prefixed storage", () => {
		const path = fixture();
		const key = "sec3-bom-private-key";
		writeFileSync(path, `\uFEFF${JSON.stringify({ trial: { type: "api_key", key } })}`);
		expect(readStoredCredential("trial", path)).toEqual({ type: "api_key", key });
		expect(redactSecrets(key)).not.toContain(key);
	});
	it("refuses a credential path that is not a file, and keeps working through the user's own link", () => {
		// Something other than a regular file at the credential path: refused before anything is written.
		const odd = fixture();
		mkdirSync(odd);
		expect(() => new FileAuthStorageBackend(odd)).toThrow("unexpected type");
		// Linked file contents stay intact while its permissions become owner-only.
		const path = fixture();
		const target = `${path}.target`;
		writeFileSync(target, "{}", { mode: 0o644 });
		symlinkSync(target, path);
		expect(() => new FileAuthStorageBackend(path)).not.toThrow();
		expect(readFileSync(target, "utf8")).toBe("{}");
		expect(statSync(target).mode & 0o777).toBe(0o600);
	});
	it("narrows hard-linked credentials and detaches future writes", () => {
		const path = fixture();
		const link = `${path}.link`;
		writeFileSync(path, "{}");
		linkSync(path, link);
		chmodSync(path, 0o644);
		const backend = new FileAuthStorageBackend(path);
		expect(statSync(path).nlink).toBe(1);
		expect(statSync(link).mode & 0o777).toBe(0o600); // the old name loses group and other access too
		backend.withLock(() => ({ result: undefined, next: '{"new":"credential"}' }));
		expect(readFileSync(link, "utf8")).toBe("{}");
	});
});
