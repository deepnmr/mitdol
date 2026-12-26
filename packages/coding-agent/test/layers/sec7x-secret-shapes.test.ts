// Credentials are found in connection strings, arguments and headers whatever the URL parser makes of them.
// vitest: isolated (registers process-wide test values)
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ENV_AGENT_DIR } from "../../src/config.ts";
import { AuthStorage } from "../../src/core/auth-storage.ts";
import { ModelRuntime } from "../../src/core/model-runtime.ts";
import { createAgentSession } from "../../src/core/sdk.ts";
import { SessionManager } from "../../src/core/session-manager.ts";
import type { LayerScriptedRequest } from "../../src/layers/api-types.ts";
import { toProviderConfig } from "../../src/layers/scripted-provider.ts";
import { collectCredentialText, collectKnownSecrets, redactSecrets, secretCount } from "../../src/layers/secrets.ts";
import { createJsonEventSerializer } from "../../src/modes/json-event.ts";

const login = (user: string, password: string) => [user, password].join(":");
/** A distinct dummy password per case. */
const fake = (name: string) => `${name}Fake`.repeat(2);

let dir: string;
beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "secret-shapes-"));
});
afterEach(() => {
	vi.unstubAllEnvs();
	rmSync(dir, { recursive: true, force: true });
});
const collect = (value: string) => collectKnownSecrets(dir, { SETTING: value });

it("178-1 masks passwords of URLs the parser rejects in tool output, the session file and JSON events", async () => {
	const secrets = {
		hosts: fake("hosts"),
		jdbc: fake("jdbc"),
		slash: `raw/${fake("slash")}`,
		hash: `raw#${fake("hash")}`,
		question: `raw?${fake("question")}`,
		escaped: `p%40${fake("escaped")}`,
		inside: fake("inside"),
		numeric: `12/${fake("numeric")}`,
	};
	const env = {
		SEC7X_HOSTS: `mongodb://${login("app", secrets.hosts)}@h1.invalid:27017,h2.invalid:27017/db?owner=me@example.com`,
		SEC7X_JDBC: `jdbc:mysql://${login("app", secrets.jdbc)}@db.invalid/data`,
		SEC7X_SLASH: `postgres://${login("app", secrets.slash)}@db.invalid/data`,
		SEC7X_HASH: `postgres://${login("app", secrets.hash)}@db.invalid/data`,
		SEC7X_QUESTION: `postgres://${login("app", secrets.question)}@db.invalid/data`,
		SEC7X_ESCAPED: `mongodb://${login("app", secrets.escaped)}@h1.invalid:1,h2.invalid:2/db`,
		SEC7X_INSIDE: `connect to amqp://${login("app", secrets.inside)}@queue.invalid now`,
		SEC7X_NUMERIC: `postgres://${login("app", secrets.numeric)}@db.invalid/data`,
		SEC7X_DECODED: decodeURIComponent(secrets.escaped),
	};
	const names = Object.keys(env);
	const command = names.map((name) => `printf '%s=%s\\n' ${name} "$${name}"`).join("; ");
	const requests: LayerScriptedRequest[] = [];
	let runtime: ModelRuntime | undefined;
	let dispose: (() => Promise<void>) | undefined;
	try {
		vi.stubEnv(ENV_AGENT_DIR, dir);
		for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
		collectKnownSecrets(dir, process.env);
		runtime = await ModelRuntime.create({
			credentials: AuthStorage.inMemory(),
			modelsPath: join(dir, "models.json"),
		});
		runtime.registerProvider(
			"offline",
			toProviderConfig({
				kind: "scripted",
				models: [{ id: "local" }],
				respond(request) {
					requests.push(request);
					return request.turn === 0
						? { kind: "message", toolCalls: [{ name: "bash", arguments: { command } }] }
						: { kind: "message", text: "done" };
				},
			}),
		);
		const manager = SessionManager.create(dir, join(dir, "sessions"));
		const { session } = await createAgentSession({
			cwd: dir,
			agentDir: dir,
			model: runtime.getModel("offline", "local")!,
			modelRuntime: runtime,
			sessionManager: manager,
		});
		dispose = async () => session.dispose();
		const lines: string[] = [];
		const serialize = createJsonEventSerializer();
		session.subscribe((event) => lines.push(serialize(event)));
		await session.prompt("Print the settings");
		const raw = JSON.stringify(session.messages.find((message) => message.role === "toolResult"));
		for (const [name, value] of Object.entries(env)) expect(raw).toContain(`${name}=${value}`);
		for (const [sink, output] of Object.entries({
			tool: requests[1].toolResults[0].text,
			session: readFileSync(manager.getSessionFile()!, "utf8"),
			json: lines.join(""),
		})) {
			for (const name of names) expect(output).toContain(`${name}=`);
			const originals = [...Object.values(secrets), env.SEC7X_DECODED];
			expect
				.soft(
					originals.filter((value) => output.includes(value)),
					`${sink} leaked values`,
				)
				.toEqual([]);
		}
	} finally {
		await dispose?.();
		await runtime?.dispose();
	}
});

it("178-1 finds every login of a list, nested links, oracle and semicolon forms", () => {
	const names = ["first", "second", "nested", "oracle", "server", "blank"];
	const [first, second, nested, oracle, server, blank] = names.map(fake);
	collect(`amqp://${login("a", first)}@one.invalid,amqp://${login("b", second)}@two.invalid`);
	collect(`https://host.invalid/?next=https://${login("c", nested)}@other.invalid`);
	collect(`jdbc:oracle:thin:scott/${oracle}@//db.invalid:1521/service`);
	collect(`jdbc:sqlserver://db.invalid:1433;user=sa;password=${server};encrypt=true`);
	collect(`mongodb://${login("d", `${blank} two`)}@h1.invalid:1,h2.invalid:2/db`);
	collect(`https://${login("e", fake("plain"))}@host.invalid/?token=${fake("query")} with blank`);
	for (const value of [first, second, nested, oracle, server, `${blank} two`, `${fake("query")} with blank`]) {
		expect.soft(redactSecrets(`value ${value} end`)).toBe("value [redacted] end");
	}
});

it("178-1 registers nothing for addresses and URLs without a login", () => {
	const before = secretCount();
	for (const value of [
		"https://host.invalid/a@b",
		"https://host.invalid:8080/folder/someone@example.com",
		"https://registry.invalid/@scope/package",
		"someone.longname@example.com",
		"git@example.com:group/project.git",
		"see https://host.invalid/page or write to someone@example.com",
		"notes://",
		"https://host.invalid/keys/name=ordinary-value",
		"://someone:something@host",
	]) {
		collect(value);
		expect.soft(secretCount(), value).toBe(before);
	}
});

it("178-1 reads long values without a login and registers nothing", () => {
	const before = secretCount();
	const text = "a".repeat(2_000_000);
	collect(text);
	collect(`${text}://${text}`);
	expect(secretCount()).toBe(before);
});

it("178-2 masks a login as it is spelled in the setting", () => {
	const password = "p%40ss{word}";
	const user = "us%40er{name}";
	collect(`https://${login(user, password)}@host.invalid/`);
	for (const value of [password, "p@ss{word}", user, "us@er{name}"]) {
		expect.soft(redactSecrets(value)).toBe("[redacted]");
	}
});

it("178-4 masks pwd and pw URL parameters but not the working folder", () => {
	collect("mssql://host.invalid/db?user=sa&pwd=LongPassword1");
	collect("mssql://host.invalid/db?user=sa&PW=LongPassword2");
	for (const value of ["LongPassword1", "LongPassword2"]) expect.soft(redactSecrets(value)).toBe("[redacted]");
	const before = secretCount();
	collectKnownSecrets(dir, { PWD: "/work/project" });
	expect(secretCount()).toBe(before);
});

it("179-4 masks credentials in single-dash, NAME=value and header arguments", () => {
	const names = ["pair", "joined", "dash", "long", "short", "glued", "inline", "alone", "keyhead"];
	const [pair, joined, dash, long, short, glued, inline, alone, keyhead] = names.map((name) => `${name}-credential-1`);
	collectCredentialText(
		JSON.stringify({
			args: [
				"-e",
				`API_KEY=${pair}`,
				`-eAPI_KEY=${joined}`,
				"-token",
				dash,
				"--header",
				`Authorization: Bearer ${long}`,
				"-H",
				`Authorization: Bearer ${short}`,
				`-HAuthorization: Bearer ${glued}`,
				`--header=Authorization: Bearer ${inline}`,
				"-H",
				`X-Api-Key: ${keyhead}`,
			],
			token: `Authorization: Bearer ${alone}`,
		}),
	);
	for (const value of [pair, joined, dash, long, short, glued, inline, alone, keyhead]) {
		expect.soft(redactSecrets(value)).toBe("[redacted]");
	}
	const before = secretCount();
	collectCredentialText(
		JSON.stringify({ args: ["-e", "NODE_ENV=production", "-H", "Accept: application/json", "-y", "some-package"] }),
	);
	expect(secretCount()).toBe(before);
});
