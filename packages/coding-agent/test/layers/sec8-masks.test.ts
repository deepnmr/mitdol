// Credentials inside URLs without a host, webhook names, authorization schemes and nested arguments are registered.
// vitest: isolated (registers process-wide test values)
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Api, type Model, normalizeContext } from "@earendil-works/pi-ai";
import { getApiProvider } from "@earendil-works/pi-ai/compat";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { toProviderConfig } from "../../src/layers/scripted-provider.ts";
import {
	collectCredentialText,
	collectKnownSecrets,
	isSensitiveVariable,
	redactSecrets,
	secretCount,
} from "../../src/layers/secrets.ts";

/** A distinct dummy value per case. */
const fake = (name: string) => `${name}Fake`.repeat(2);

let dir: string;
beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "sec8-masks-"));
});
afterEach(() => {
	vi.unstubAllEnvs();
	rmSync(dir, { recursive: true, force: true });
});

function endpoint(headers: Record<string, string>) {
	return toProviderConfig({
		kind: "endpoint",
		api: "openai-completions",
		baseUrl: "https://example.invalid",
		headers,
		models: [],
	});
}

it("122-1 masks sensitive options of URLs with an empty authority", () => {
	const [query, fragment, option] = ["emptyQuery", "emptyFragment", "emptyOption"].map(fake);
	collectKnownSecrets(dir, {
		SETTING_ONE: `postgresql:///db?host=/cloudsql/example&user=app&password=${query}`,
		SETTING_TWO: `custom:///db#access_token=${fragment}`,
		SETTING_THREE: `custom:///db;password=${option};mode=ordinary`,
	});
	for (const value of [query, fragment, option]) expect.soft(redactSecrets(`v ${value} end`)).toBe("v [redacted] end");
	expect(redactSecrets("/cloudsql/example")).toBe("/cloudsql/example");
});

it("122-1 registers nothing for ordinary URLs with an empty authority", () => {
	const before = secretCount();
	collectKnownSecrets(dir, {
		SETTING_ONE: "file:///C:/Users/someone@example/document.txt",
		SETTING_TWO: "file:///work/project?mode=ordinary-value",
		SETTING_THREE: "postgresql:///db?host=/cloudsql/example&user=ordinary-user",
	});
	expect(secretCount()).toBe(before);
});

it("122-2 treats webhook names with and without an address suffix as sensitive", () => {
	for (const name of ["SLACK_WEBHOOK", "DISCORD_WEBHOOK", "slackWebhook", "TEAM_WEBHOOK_URL", "TEAM_WEBHOOK_URI"])
		expect.soft(isSensitiveVariable(name), name).toBe(true);
	for (const name of ["WEBHOOK_PORT", "WEBHOOK_HOST", "WEBHOOK_PATH", "WEBHOOKS_ENABLED", "PLAIN_URI"])
		expect.soft(isSensitiveVariable(name), name).toBe(false);
	const address = "https://example.invalid/hooks/sample-value";
	collectKnownSecrets(dir, { SLACK_WEBHOOK: address });
	expect(redactSecrets(address)).toBe("[redacted]");
});

it("123-1 masks the credential after any authorization scheme", () => {
	const names = ["schemeField", "schemeArgument", "schemeProxy", "schemePrefix", "schemeQuoted", "schemeBare"];
	const [field, argument, proxy, prefix, quoted, bare] = names.map(fake);
	collectCredentialText(
		JSON.stringify({
			one: { headers: { Authorization: `token ${field}` } },
			two: { args: ["-H", `Authorization: ApiKey ${argument}`] },
			three: { headers: { "Proxy-Authorization": `Custom ${proxy}` } },
			four: { token: `Authorization: token ${prefix}` },
			five: { headers: { authorization: `Custom realm="ordinary-realm", token="${quoted}", signature=${bare}` } },
		}),
	);
	for (const value of [field, argument, proxy, prefix, quoted, bare])
		expect.soft(redactSecrets(`invalid: ${value}.`)).toBe("invalid: [redacted].");
	expect(redactSecrets("ordinary-realm")).toBe("ordinary-realm");
});

it("123-1 does not split other sensitive values at a blank", () => {
	collectCredentialText(
		JSON.stringify({ passphrase: "first ordinary words", headers: { "X-Title": "sample project title" } }),
	);
	for (const value of ["ordinary words", "project title"]) expect.soft(redactSecrets(value)).toBe(value);
	expect(redactSecrets("first ordinary words")).toBe("[redacted]");
});

it("123-2 masks a sensitive assignment inside an option value", () => {
	const [long, single, registry] = ["nestedLong", "nestedSingle", "nestedRegistry"].map(fake);
	collectCredentialText(
		JSON.stringify({
			args: [`--env=API_KEY=${long}`, `-e=SERVICE_TOKEN=${single}`, `--//registry.invalid/:_authToken=${registry}`],
		}),
	);
	for (const value of [long, single, registry]) expect.soft(redactSecrets(value)).toBe("[redacted]");
	const before = secretCount();
	collectCredentialText(
		JSON.stringify({ args: ["--env=NODE_ENV=production", "--define=mode=ordinary-value", "--filter=name=sample"] }),
	);
	expect(secretCount()).toBe(before);
});

it("113-1 masks the bare credential of declared and resolved endpoint headers", () => {
	const names = ["literalHeader", "initialHeader", "rotatedHeader", "namedHeader"];
	const [literal, initial, rotated, named] = names.map(fake);
	vi.stubEnv("SEC8_HEADER_TOKEN", initial);
	vi.stubEnv("SEC8_PLAIN", named);
	vi.stubEnv("SEC8_REGION", "ordinary-region");
	const config = endpoint({
		Authorization: "Bearer $SEC8_HEADER_TOKEN",
		"Proxy-Authorization": `token ${literal}`,
		"X-Api-Key": `prefix-${"$"}{SEC8_PLAIN}`,
		"X-Region": "area/$SEC8_REGION",
	});
	for (const value of [literal, initial, named]) expect.soft(redactSecrets(`bad: ${value}`)).toBe("bad: [redacted]");
	const spy = vi.spyOn(getApiProvider("openai-completions")!, "streamSimple").mockImplementation(() => {
		throw new Error("request intercepted");
	});
	const model: Model<Api> = {
		id: "one",
		name: "One",
		provider: "sec8",
		api: "openai-completions",
		baseUrl: "https://example.invalid",
		reasoning: false,
		input: ["text"],
		contextWindow: 100,
		maxTokens: 20,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	};
	try {
		vi.stubEnv("SEC8_HEADER_TOKEN", rotated);
		expect(() => config.streamSimple!(model, normalizeContext({ messages: [] }))).toThrow("request intercepted");
		expect(spy.mock.lastCall?.[2]?.headers).toMatchObject({ Authorization: `Bearer ${rotated}` });
		expect(redactSecrets(`bad: ${rotated}`)).toBe("bad: [redacted]");
	} finally {
		spy.mockRestore();
	}
	for (const value of ["ordinary-region", "$SEC8_HEADER_TOKEN"]) expect.soft(redactSecrets(value)).toBe(value);
});
