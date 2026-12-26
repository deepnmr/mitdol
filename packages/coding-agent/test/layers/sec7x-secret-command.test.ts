// The output of a "!command" setting is known to the redactor from the one run that produced it.
// vitest: isolated (registers process-wide secrets)
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import {
	clearConfigValueCache,
	resolveConfigValue,
	resolveConfigValueOrThrow,
	resolveHeadersOrThrow,
} from "../../src/core/resolve-config-value.ts";
import { redactSecrets, secretCount } from "../../src/layers/secrets.ts";

let dir: string;
beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "secret-command-"));
	clearConfigValueCache();
});
afterEach(() => {
	clearConfigValueCache();
	rmSync(dir, { recursive: true, force: true });
});

/** A command that prints the value and leaves one line per run in a file. */
function command(name: string, value: string): { config: string; runs: () => number } {
	const source = join(dir, name);
	writeFileSync(source, value);
	return {
		config: `!echo run >> '${source}.runs'; cat '${source}'`,
		runs: () => (existsSync(`${source}.runs`) ? readFileSync(`${source}.runs`, "utf8").trim().split("\n").length : 0),
	};
}

it("068-3 masks command output of keys and headers after exactly one run each", () => {
	const key = command("key", "resolved-api-key-0123456789");
	const header = command("header", "resolved-header-0123456789");
	const cached = command("cached", "resolved-cached-0123456789");
	expect(resolveConfigValueOrThrow(key.config, "key")).toBe("resolved-api-key-0123456789");
	expect(resolveHeadersOrThrow({ "X-Any": header.config }, "server")).toEqual({
		"X-Any": "resolved-header-0123456789",
	});
	resolveConfigValue(cached.config);
	resolveConfigValue(cached.config);
	for (const value of ["resolved-api-key-0123456789", "resolved-header-0123456789", "resolved-cached-0123456789"]) {
		expect.soft(redactSecrets(`value ${value}`)).toBe("value [redacted]");
	}
	expect([key.runs(), header.runs(), cached.runs()]).toEqual([1, 1, 1]);
});

it("068-3 leaves short and empty command output unregistered", () => {
	const before = secretCount();
	for (const [index, value] of ["true", "1", "1234567", ""].entries()) {
		const short = command(`short-${index}`, value);
		expect(resolveConfigValue(short.config)).toBe(value || undefined);
		expect(short.runs()).toBe(1);
	}
	expect(secretCount()).toBe(before);
	expect(redactSecrets("true 1 1234567")).toBe("true 1 1234567");
});
