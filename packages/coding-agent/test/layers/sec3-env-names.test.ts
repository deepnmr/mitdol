// Which environment variable names are read as holding a credential.

import { describe, expect, it } from "vitest";
import { isSensitiveVariable } from "../../src/layers/secrets.ts";

describe("environment variable names", () => {
	it.each([
		"OPENAI_API_KEY",
		"MY_APIKEY",
		"GITHUB_TOKEN",
		"DB_PASSWORD",
		"CLIENT_SECRET",
		"SERVICE_CREDENTIALS",
		"GH_PAT",
		"PROXY_AUTH",
		"CUSTOM_session",
		"SITE_COOKIE",
	])("%s holds a credential", (name) => {
		expect(isSensitiveVariable(name)).toBe(true);
	});

	// A part of a word is not the word (PATH is not "pat"), and a name that says it holds a location does not
	// hold the credential itself.
	it.each([
		"PATH",
		"MANPATH",
		"TERM_SESSION_ID",
		"SSH_AUTH_SOCK",
		"XDG_SESSION_PATH",
		"AUTHOR",
		"PATTERN",
		"PRIVATELY",
		"KEY_FILE",
		"TOKEN_URL",
		"HOME",
		"LANG",
	])("%s does not", (name) => {
		expect(isSensitiveVariable(name)).toBe(false);
	});
});
