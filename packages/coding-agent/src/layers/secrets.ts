// Process-wide known credentials are redacted only at persistence and wire boundaries.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import type { AssistantMessage, ToolCall } from "@earendil-works/pi-ai";
import { parseStreamingJson } from "@earendil-works/pi-ai/utils/json-parse";
import type { AgentSessionEvent } from "../core/agent-session.ts";

const secrets = new Set<string>();
const forms = new Set<string>();
let matcher: RegExp | undefined;
let dirty = false;
let needles: string[] = [];
let carryLength = 0;

// Provider-private buffers (partialArgs, partialJson) must not accompany the public arguments.
function publicToolCall(call: ToolCall, args: ToolCall["arguments"]): ToolCall {
	const { type, id, name, namespace, thoughtSignature, argumentsError } = call;
	return { type, id, name, namespace, thoughtSignature, argumentsError, arguments: args };
}

/** Keep stream carries private, and expose only released content in cumulative snapshots. */
export function createEventRedactor(): (event: AgentSessionEvent) => AgentSessionEvent[] {
	const streams = new Map<number, { stream: ReturnType<typeof createStreamRedactor>; emitted: string }>();
	const snapshot = (message: AssistantMessage): AssistantMessage => ({
		...message,
		content: message.content.map((block, index) => {
			const state = streams.get(index);
			if (!state) return block.type === "toolCall" ? publicToolCall(block, block.arguments) : block;
			switch (block.type) {
				case "text":
					return { ...block, text: state.emitted };
				case "thinking":
					return { ...block, thinking: state.emitted };
				case "toolCall":
					return publicToolCall(block, parseStreamingJson<ToolCall["arguments"]>(state.emitted));
				default:
					return block;
			}
		}),
	});
	return (event) => {
		if (event.type === "message_start" || event.type === "message_end") streams.clear();
		if (event.type !== "message_update") return [redactValue(event)];
		const update = event.assistantMessageEvent;
		const output: AgentSessionEvent[] = [];
		switch (update.type) {
			case "text_start":
			case "thinking_start":
			case "toolcall_start":
				streams.set(update.contentIndex, {
					stream: update.type === "toolcall_start" ? createToolStreamRedactor() : createStreamRedactor(),
					emitted: "",
				});
				break;
			case "text_delta":
			case "thinking_delta":
			case "toolcall_delta": {
				let state = streams.get(update.contentIndex);
				if (!state) {
					state = {
						stream: update.type === "toolcall_delta" ? createToolStreamRedactor() : createStreamRedactor(),
						emitted: "",
					};
					streams.set(update.contentIndex, state);
				}
				const delta = state.stream.push(update.delta);
				state.emitted += delta;
				output.push({ ...event, assistantMessageEvent: { ...update, delta } });
				break;
			}
			case "text_end":
			case "thinking_end":
			case "toolcall_end": {
				const state = streams.get(update.contentIndex);
				if (state) {
					const delta = state.stream.flush();
					state.emitted += delta;
					if (delta)
						output.push({
							...event,
							assistantMessageEvent: {
								type:
									update.type === "text_end"
										? "text_delta"
										: update.type === "thinking_end"
											? "thinking_delta"
											: "toolcall_delta",
								contentIndex: update.contentIndex,
								delta,
								partial: update.partial,
							},
						});
				}
				output.push(
					update.type === "toolcall_end"
						? {
								...event,
								assistantMessageEvent: {
									...update,
									toolCall: publicToolCall(update.toolCall, update.toolCall.arguments),
								},
							}
						: event,
				);
				break;
			}
			default:
				output.push(event);
		}
		if (!output.length) output.push(event);
		return output.map((item) => {
			if (item.type !== "message_update") return item;
			const update = item.assistantMessageEvent;
			if (update.type === "done") {
				return redactValue({
					...item,
					message: item.message.role === "assistant" ? snapshot(item.message) : item.message,
					assistantMessageEvent: { ...update, message: snapshot(update.message) },
				});
			}
			if (update.type === "error") {
				return redactValue({
					...item,
					message: item.message.role === "assistant" ? snapshot(item.message) : item.message,
					assistantMessageEvent: { ...update, error: snapshot(update.error) },
				});
			}
			return redactValue({
				...item,
				message: item.message.role === "assistant" ? snapshot(item.message) : item.message,
				assistantMessageEvent: { ...update, partial: snapshot(update.partial) },
			});
		});
	};
}

// Canonicalize complete JSON escapes before matching, keeping incomplete code units private.
function createToolStreamRedactor(): ReturnType<typeof createStreamRedactor> {
	const stream = createStreamRedactor();
	let pending = "";
	return {
		push(text) {
			pending += text;
			let normalized = "";
			let index = 0;
			while (index < pending.length) {
				if (pending[index] !== "\\") {
					normalized += pending[index++];
					continue;
				}
				if (index + 1 === pending.length) break;
				if (pending[index + 1] !== "u") {
					normalized += pending[index + 1] === "/" ? "/" : pending.slice(index, index + 2);
					index += 2;
					continue;
				}
				if (pending.length - index < 6) break;
				const escapedUnit = pending.slice(index, index + 6);
				if (!/^\\u[0-9a-f]{4}$/i.test(escapedUnit)) {
					normalized += pending[index++];
					continue;
				}
				const code = Number.parseInt(escapedUnit.slice(2), 16);
				if (code >= 0xd800 && code <= 0xdbff && pending.length - index < 12) break;
				const pair = pending.slice(index, index + 12);
				const size =
					code >= 0xd800 && code <= 0xdbff && /^\\u[0-9a-f]{4}\\ud[c-f][0-9a-f]{2}$/i.test(pair) ? 12 : 6;
				normalized += JSON.stringify(JSON.parse(`"${pending.slice(index, index + size)}"`)).slice(1, -1);
				index += size;
			}
			pending = pending.slice(index);
			return stream.push(normalized);
		},
		flush() {
			const result = stream.push(pending) + stream.flush();
			pending = "";
			return result;
		},
	};
}

const isEncodedCharacter = (text: string, index: number): boolean => /^[A-Za-z0-9+/_-]$/.test(text.charAt(index));

/** The run of base64 characters that a cut at `index` would split, or undefined when it splits none. */
function encodedRunAround(text: string, index: number): { start: number; end: number } | undefined {
	let start = index;
	while (text[index] === "=" && text[start - 1] === "=") start--;
	if (!isEncodedCharacter(text, start - 1) || !(isEncodedCharacter(text, index) || text[index] === "=")) return;
	while (isEncodedCharacter(text, start - 1)) start--;
	let end = index;
	while (isEncodedCharacter(text, end)) end++;
	return { start, end };
}

/** Redact consecutive chunks without exposing a credential across chunk boundaries. */
export function createStreamRedactor(): { push(text: string): string; flush(): string } {
	let pending = "";
	/** The encoded run being streamed held a credential and was replaced as a whole; the rest of it is dropped. */
	let droppingRun = false;
	return {
		push(text) {
			pending += droppingRun ? text.replace(/^[A-Za-z0-9+/_=-]+/, "") : text;
			if (droppingRun && pending === "") return "";
			droppingRun = false;
			redactSecrets(""); // Refresh the matcher after credentials registered during the stream.
			let end = Math.max(0, pending.length - carryLength);
			const run = encodedRunAround(pending, end);
			if (run) {
				// A credential inside an encoded run is only recognized when the run is decoded from its start.
				const bound = Math.ceil(((carryLength + 1) * 4) / 3) + 8;
				end = run.start;
				if (pending.length - run.start > bound && /^={0,2}$/.test(pending.slice(run.end, run.end + 3))) {
					if (redactEncoded(pending.slice(run.start)) !== pending.slice(run.start)) {
						droppingRun = true;
						end = pending.length;
					} else {
						// Whole groups of four keep the rest decodable; the held part is longer than any encoded credential.
						end += Math.floor((pending.length - bound - run.start) / 4) * 4;
					}
				}
			}
			if (matcher) {
				matcher.lastIndex = 0;
				for (let match = matcher.exec(pending); match && match.index < end; match = matcher.exec(pending)) {
					end = Math.max(end, match.index + match[0].length);
				}
			}
			const result = redactSecrets(pending.slice(0, end));
			pending = pending.slice(end);
			return result;
		},
		flush() {
			const result = redactSecrets(pending);
			pending = "";
			droppingRun = false;
			return result;
		},
	};
}

/** Register a credential without retaining short, commonly occurring strings. */
export function registerSecret(value: string): void {
	if (value.length < 8 || secrets.has(value)) return;
	secrets.add(value);
	forms.add(value);
	const escaped = JSON.stringify(value).slice(1, -1);
	forms.add(escaped);
	forms.add(JSON.stringify(escaped).slice(1, -1));
	forms.add(encodeURIComponent(value.toWellFormed()));
	if (value.includes("\n")) {
		forms.add(value.replace(/\r?\n/g, "\r\n"));
		// Read, grep and diff decorate individual lines. Keep distinctive body lines, not
		// shared delimiters, prose or repeated padding. Bound the extra matcher entries.
		let remaining = 128;
		for (const [line] of value.matchAll(/[^\r\n]+/g)) {
			const body = line.trim();
			if (body.length < 8 || /\s|^-----|-----$/.test(body) || secrets.has(body)) continue;
			if (new Set(body).size < 6 || !/[a-zA-Z]/.test(body)) continue;
			if (!/[\d+/=_-]/.test(body) && !(body.length >= 16 && /[a-z]/.test(body) && /[A-Z]/.test(body))) continue;
			registerSecret(body);
			if (--remaining === 0) break;
		}
	}
	forms.add(Buffer.from(value).toString("base64"));
	forms.add(Buffer.from(value).toString("base64url"));
	dirty = true;
}

/** Files in the agent folder that hold credentials. */
const CREDENTIAL_FILES = ["auth.json", "mcp-auth.json", "models.json"];

/**
 * True for an environment variable whose NAME says it holds a credential. The strong words count anywhere in the
 * name (MY_APIKEY, GITHUB_TOKEN); the weak ones only as a whole word of it, so PATH is not read as "pat" and
 * TERM_SESSION_ID not as a session secret. A name that says it holds a location (SSH_AUTH_SOCK, a *_FILE, a
 * *_DIR) is not a credential value.
 */
export function isSensitiveVariable(name: string): boolean {
	const normalized = name
		.replace(/([a-z\d])([A-Z])/g, "$1_$2")
		.replaceAll("-", "_")
		.toUpperCase();
	const words = normalized.split("_");
	if (normalized === "TERM_SESSION_ID") return false;
	if (/(?:^|_)(?:SECRET|TOKEN|SESSION)_ID$|(?:^|_)WEBHOOK(?:_UR[LI])?$|(?:^|_)CONNECTION_STRING$/.test(normalized))
		return true;
	if (["SOCK", "SOCKET", "PATH", "DIR", "FILE", "HOME", "ID", "URL", "HOST", "PORT"].includes(words.at(-1) ?? "")) {
		return false;
	}
	if (/KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|PASSPHRASE/i.test(name)) return true;
	if (words.length > 1 && words.at(-1) === "PWD") return true;
	return words.some((word) =>
		["AUTH", "AUTHORIZATION", "BEARER", "COOKIE", "SESSION", "SIGNATURE", "SIG", "PAT", "PRIVATE", "PASS"].includes(
			word,
		),
	);
}

function registerUrlPart(part: string): void {
	registerSecret(part);
	try {
		registerSecret(decodeURIComponent(part));
	} catch {
		// A malformed percent escape still has its literal spelling registered.
	}
}

/** Registers the user name and password of `user:password` in their original spelling. */
function registerLogin(login: string): void {
	const colon = login.indexOf(":");
	registerUrlPart(colon === -1 ? login : login.slice(0, colon));
	if (colon !== -1) registerUrlPart(login.slice(colon + 1));
}

function collectUrlFields(fields: readonly string[]): void {
	for (const field of fields) {
		if (!field.includes("=")) continue;
		// Keep the original spelling too: '+' and lower-case escapes need not round-trip.
		for (const [key, decoded] of new URLSearchParams(field)) {
			// PWD is the working folder only as an environment variable.
			if (!isSensitiveVariable(key) && !/^(?:pwd|pw)$/i.test(key)) continue;
			registerSecret(field.slice(field.indexOf("=") + 1));
			registerSecret(decoded);
		}
	}
}

/** One URL as it is written, from its scheme on; `raw` starts after `://`. */
function collectUrl(scheme: string, raw: string): void {
	const url = URL.parse(`${scheme}://${raw}`);
	const authority = /^[^/?#]*/.exec(raw)![0];
	const hostless = url !== null && !url.host && !authority;
	if (hostless && url.protocol === "file:") return;
	const at = authority.lastIndexOf("@");
	if (hostless) {
		// `scheme:///path` has no login, but its options may still carry credentials.
	} else if (url?.host && at !== -1) {
		for (const part of [url.username, url.password]) registerUrlPart(part);
		registerLogin(authority.slice(0, at));
	} else if (
		!url?.host ||
		authority.endsWith(":") ||
		(!/^(?:https?|wss?)$/i.test(scheme) && /:\d+$/.test(authority))
	) {
		// The parser rejected the text or took the start of a password for a port. A later "@" may belong to an option
		// or to the password itself, so the text up to each of the first ones counts as a login.
		let end = raw.indexOf("@");
		for (let count = 0; end !== -1 && count < 8; count++, end = raw.indexOf("@", end + 1)) {
			if (raw.lastIndexOf(":", end) !== -1 || end < authority.length) registerLogin(raw.slice(0, end));
		}
	}
	if (url?.host) collectUrlFields([...url.search.slice(1).split("&"), ...url.hash.slice(1).split("&")]);
	const query = raw.indexOf("?");
	if (query !== -1) collectUrlFields(raw.slice(query + 1).split(/[&#]/));
	collectUrlFields(raw.split(/[;?&#]/).slice(1));
}

/** Finds every `scheme://` in a value: alone, after a prefix such as `jdbc:`, in a list or inside another URL. */
function collectUrlCredentials(value: string): void {
	const oracle = /\bjdbc:oracle:[a-z\d]+:([^/@\s]+)\/([^@\s]+)@/i.exec(value);
	if (oracle) for (const part of oracle.slice(1)) registerUrlPart(part);
	for (let at = value.indexOf("://"); at !== -1; at = value.indexOf("://", at + 3)) {
		const scheme = /[a-z][a-z\d+.-]*$/i.exec(value.slice(Math.max(0, at - 32), at))?.[0];
		if (!scheme) continue;
		const rest = value.slice(at + 3);
		const text = /^[^\s"'`<>]*/.exec(rest)![0];
		// Another URL may follow in the same word; a password may also contain "://" itself.
		const next = /[a-z][a-z\d+.-]{0,31}:\/\//i.exec(text)?.index ?? text.length;
		const own = text.slice(0, next);
		collectUrl(scheme, own.includes("@") ? own : text);
		// A value that is one URL may hold blanks or quotes in its password.
		const line = /^[^\r\n]*/.exec(rest)![0];
		if (line.length > text.length && /^\s*[a-z][a-z\d+.:-]*$/i.test(value.slice(0, at))) collectUrl(scheme, line);
	}
}

/** Registers what a header argument (`Name: value`) carries when its name or its scheme says it is a credential. */
function collectHeader(text: string): void {
	const header = /^\s*([\w-]+):\s*(.*)$/s.exec(text);
	if (header && (isSensitiveVariable(header[1]) || /^(?:Bearer|Basic)\s/i.test(header[2])))
		collectSensitiveText(header[2], header[1]);
}

/**
 * Registers a sensitive value and the credential it carries after `Bearer` or `Basic`. In an authorization header,
 * by `name` or by a `Name:` prefix of the value, any scheme counts, and so do its sensitive `name=value` parameters.
 */
export function collectSensitiveText(value: string, name = ""): void {
	registerSecret(value);
	const [, prefix = "", text] = /^\s*(?:([\w-]+):\s*)?(.*)$/s.exec(value)!;
	const authorization = /^([\w-]+)\s+(\S.*)$/s.exec(text.trimEnd());
	if (!authorization) return;
	const [whole, scheme, credential] = authorization;
	const isAuthorization = [name, prefix].some((header) => /^(?:proxy-)?authorization$/i.test(header));
	if (!isAuthorization && !(/^(?:Bearer|Basic)$/i.test(scheme) && !/\s/.test(credential))) return;
	registerSecret(whole);
	registerSecret(credential);
	if (!isAuthorization) return;
	for (const [, key, quoted, bare] of credential.matchAll(/(?<![\w-])([\w-]+)\s*=\s*(?:"([^"]*)"|([^\s,"]+))/g)) {
		if (isSensitiveVariable(key)) registerSecret(quoted ?? bare);
	}
}

/** Finds credentials in a command line: `--token value`, `-token=value`, `NAME=value`, `--env=NAME=value` and header options. */
function collectArguments(args: readonly unknown[]): void {
	let previous: string | undefined;
	for (const item of args) {
		if (typeof item !== "string") {
			previous = undefined;
			continue;
		}
		if (previous !== undefined && /^--?(?:header|H)$/.test(previous)) collectHeader(item);
		else if (previous !== undefined && isSensitiveVariable(previous.replace(/^--?/, ""))) registerSecret(item);
		previous = undefined;
		const header = /^(?:--?header=|-H)(.+)$/s.exec(item);
		if (header) {
			collectHeader(header[1]);
			continue;
		}
		// npm writes a registry's option as `--//host/:_authToken=value`.
		const pattern = /^(?:--?)?(?:[^=\s]*:)?([\w.-]+)=(.*)$/s;
		let assignment = pattern.exec(item);
		if (assignment && !isSensitiveVariable(assignment[1])) assignment = pattern.exec(assignment[2]);
		if (assignment && isSensitiveVariable(assignment[1])) registerSecret(assignment[2]);
		if (/^--?[^=\s]+$/.test(item)) previous = item;
	}
}

/** Collect credential strings from the credential files and sensitive environment names. */
export function collectKnownSecrets(agentDir: string, env: NodeJS.ProcessEnv): void {
	for (const [name, value] of Object.entries(env)) {
		if (value === undefined) continue;
		if (isSensitiveVariable(name)) registerSecret(value);
		collectUrlCredentials(value);
	}
	for (const file of CREDENTIAL_FILES) {
		let text: string;
		try {
			text = readFileSync(join(agentDir, file), "utf8");
		} catch {
			// A missing credential file holds no secrets; the storage that owns it reports real problems.
			continue;
		}
		collectCredentialText(text);
	}
}

/** Where and why a text is not JSON, without quoting it: the parser's own message shows the text around the error. */
function jsonProblem(text: string): string {
	const scan =
		/[ \t\r\n]*(?:([{}[\],:])|"(?:[^"\\\x00-\x1f]|\\(?:["\\/bfnrt]|u[\da-fA-F]{4}))*("?)|(-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null))?/y;
	const open: string[] = [];
	let expected: "value" | "first" | "key" | ":" | "," | "end" = "value";
	for (let at = 0; ; at = scan.lastIndex) {
		scan.lastIndex = at;
		const [token, mark, closing, literal] = scan.exec(text)!;
		const start = at + token.search(/[^ \t\r\n]|$/);
		const place = (offset: number, reason: string): string => {
			const before = text.slice(0, offset).split("\n");
			return `line ${before.length}, column ${before.at(-1)!.length + 1} (${offset === text.length ? "the text ends too early" : reason})`;
		};
		if (closing === "") return place(at + token.length, "invalid character in a text");
		const container = open.at(-1);
		const isValue = closing !== undefined || literal !== undefined;
		if (expected === "end") return place(start, "text after the end");
		if (expected === ",") {
			if (mark === ",") expected = container === "{" ? "key" : "value";
			else if (mark === (container === "{" ? "}" : "]")) open.pop();
			else return place(start, `expected ',' or '${container === "{" ? "}" : "]"}'`);
		} else if (expected === ":") {
			if (mark !== ":") return place(start, "expected ':'");
			expected = "value";
			continue;
		} else if (expected === "first" && mark === (container === "{" ? "}" : "]")) open.pop();
		else if (container === "{" && (expected === "key" || expected === "first")) {
			if (closing === undefined) return place(start, "expected a name in double quotes");
			expected = ":";
			continue;
		} else if (mark === "{" || mark === "[") {
			open.push(mark);
			expected = "first";
			continue;
		} else if (!isValue) return place(start, "unexpected character");
		if (mark !== ",") expected = open.length > 0 ? "," : "end";
	}
}

/** Parses a credential file. A broken one is reported by its path, the place and the repair, never by its content. */
export function parseCredentialFile(
	path: string,
	content: string,
	kind: "credentials" | "settings" = "credentials",
): unknown {
	const text = content.replace(/^\uFEFF/, "");
	try {
		return JSON.parse(text);
	} catch {
		const hint =
			kind === "settings" ? "Correct the JSON and retry." : "Fix the file, or delete it and sign in again.";
		throw new Error(`${path} is not valid JSON at ${jsonProblem(text)}. ${hint}`);
	}
}

/** Registers every credential string of a credential file's content (also called with what is about to be written). */
export function collectCredentialText(text: string): void {
	let data: unknown;
	try {
		data = JSON.parse(text.replace(/^\uFEFF/, ""));
	} catch {
		// Invalid content is the owning storage's problem; there is nothing to learn from it here.
		return;
	}
	// Credential files are a stored wire format: every value is inspected, none is trusted to have a shape.
	const pending: { value: unknown; sensitive: boolean; name?: string; args?: boolean }[] = [
		{ value: data, sensitive: false },
	];
	for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
		const { value, sensitive } = next;
		if (typeof value === "string") {
			collectUrlCredentials(value);
			if (sensitive) collectSensitiveText(value, next.name);
		} else if (Array.isArray(value)) {
			if (next.args) collectArguments(value);
			for (const item of value) pending.push({ value: item, sensitive, name: next.name });
		} else if (typeof value === "object" && value !== null) {
			for (const [field, child] of Object.entries(value)) {
				pending.push({
					value: child,
					name: field,
					args: field === "args",
					sensitive:
						sensitive ||
						/^(?:access|refresh|env|headers)$/i.test(field) ||
						(!/tokens?[_-]?field$/i.test(field) && isSensitiveVariable(field)),
				});
			}
		}
	}
}

/** Replace base64 runs whose decoded text holds a known credential, also combined with a user name. */
function redactEncoded(text: string): string {
	return text.replace(/[A-Za-z0-9+/_-]{11,}={0,2}/g, (candidate) => {
		const decoded = Buffer.from(candidate, "base64").toString("utf8");
		return decoded.search(matcher!) >= 0 ? "[redacted]" : candidate;
	});
}

/** Replace known raw and JSON-escaped credential occurrences, longest first. */
export function redactSecrets(text: string): string {
	if (secrets.size === 0) return text;
	if (dirty) {
		needles = [...forms].sort((a, b) => b.length - a.length);
		carryLength = needles.reduce((longest, value) => Math.max(longest, value.length - 1), 0);
		matcher = new RegExp(needles.map((value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "g");
		dirty = false;
	}
	// Decode only a bounded amount of outgoing text.
	const encoded =
		text.length <= 1_048_576
			? redactEncoded(text)
			: redactEncoded(text.slice(0, 32_768)) + text.slice(32_768, -32_768) + redactEncoded(text.slice(-32_768));
	return encoded.replace(matcher!, "[redacted]");
}

/** Redact rendered credentials even when styles or soft line breaks split them. */
export function redactRenderedLines(lines: readonly string[]): string[] {
	const plain = lines.map((line) => stripVTControlCharacters(line));
	const joined = plain.join("");
	redactSecrets("");
	const ranges: { start: number; end: number }[] = [];
	if (matcher) {
		matcher.lastIndex = 0;
		for (let match = matcher.exec(joined); match; match = matcher.exec(joined)) {
			ranges.push({ start: match.index, end: match.index + match[0].length });
		}
	}
	let offset = 0;
	return plain.map((line, index) => {
		const start = offset;
		offset += line.length;
		const overlaps = ranges.filter((range) => range.start < offset && range.end > start);
		if (!overlaps.length) return redactSecrets(lines[index]);
		let result = line;
		for (const range of overlaps.reverse()) {
			const from = Math.max(0, range.start - start);
			const to = Math.min(line.length, range.end - start);
			result = `${result.slice(0, from)}${"*".repeat(to - from)}${result.slice(to)}`;
		}
		return redactSecrets(result);
	});
}

const STRUCTURAL_KEYS = [
	"type",
	"id",
	"parentId",
	"parentSession",
	"timestamp",
	"version",
	"cwd",
	"role",
	"toolCallId",
	"parentToolCallId",
	"model",
	"modelId",
	"provider",
	"providerId",
	"api",
	"stopReason",
] as const;

type Position = "root" | "entry" | "message" | "block" | "event" | "rpc" | "tree" | "data";

// Only walk protocol edges. Once we enter outside data, even a nested object that looks
// exactly like a message is data. Identity collisions in real protocol slots must survive.
function childPosition(position: Position, record: object, key: string): Position {
	if (position === "data") return "data";
	const type: unknown = Reflect.get(record, "type");
	if (position === "root") {
		if (type === "response") {
			const command = Reflect.get(record, "command");
			if (key === "result" || (key === "data" && ["get_entries", "get_tree", "get_messages"].includes(command)))
				return "rpc";
		}
		if (key === "header" || key === "entries") return "header" in record && "entries" in record ? "entry" : "data";
		if (key === "assistantMessageEvent" && type === "message_update") return "event";
		if (key === "messages" && (type === "agent_end" || type === "turn_end")) return "message";
		if (key === "toolResults" && type === "turn_end") return "message";
		if (
			key === "message" &&
			(type === "turn_end" || type === "message_start" || type === "message_update" || type === "message_end")
		)
			return "message";
	}
	if (position === "rpc") {
		if (key === "entries") return "entry";
		if (key === "tree") return "tree";
		if (key === "messages") return "message";
	}
	if (position === "tree") {
		if (key === "entry") return "entry";
		if (key === "children") return "tree";
	}
	if (position === "event") {
		if (key === "partial" || key === "message" || key === "error") return "message";
		if (key === "toolCall") return "block";
	}
	if ((position === "root" || position === "entry") && type === "message" && key === "message") return "message";
	if (
		(position === "root" || position === "message") &&
		key === "content" &&
		Reflect.get(record, "role") === "assistant"
	)
		return "block";
	return "data";
}

function preservesIdentity(position: Position, record: object): boolean {
	if (position === "entry" || position === "message" || position === "event") return true;
	const type: unknown = Reflect.get(record, "type");
	if (position === "block") return type === "toolCall";
	if (position !== "root") return false;
	// Top-level session entry metadata can also be projected without its message body.
	return (
		("parentId" in record && ("timestamp" in record || type === "message")) ||
		(type === undefined && "customType" in record && "toolName" in record) ||
		type === "session" ||
		type === "response" ||
		type === "extension_ui_request" ||
		type === "toolCall" ||
		(typeof type === "string" && type.startsWith("tool_execution_")) ||
		Reflect.get(record, "role") === "assistant"
	);
}

/** Far beyond real data, and far below what would exhaust the call stack here or in the JSON serializer. */
const MAX_DEPTH = 500;
const OMITTED = `[omitted: data nested deeper than ${MAX_DEPTH} levels was left out of this copy]`;

/** Copy boundary data without rewriting the structural fields that identify messages and calls. */
export function redactValue<T>(value: T, structuralKeys: readonly string[] = STRUCTURAL_KEYS): T {
	const copy = (item: unknown, position: Position, depth: number): unknown => {
		if (typeof item === "string") return redactSecrets(item);
		if (typeof item !== "object" || item === null) return item;
		if (depth === MAX_DEPTH) return OMITTED;
		if (Array.isArray(item)) return item.map((child: unknown) => copy(child, position, depth + 1));
		return Object.fromEntries(
			Object.entries(item).map(([key, child]) => {
				const structural =
					position !== "data" &&
					structuralKeys.includes(key) &&
					(key !== "id" || preservesIdentity(position, item));
				if (structural && typeof child === "string") return [key, child];
				return [structural ? key : redactSecrets(key), copy(child, childPosition(position, item, key), depth + 1)];
			}),
		);
	};
	return copy(value, structuralKeys.length ? "root" : "data", 0) as T;
}

/** Redact a serialized JSON record by parsing its values, preserving JSON framing. */
export function redactJsonLine(line: string): string {
	return JSON.stringify(redactValue(JSON.parse(line))) + (line.endsWith("\n") ? "\n" : "");
}

/** Return the number of distinct registered credentials. */
export function secretCount(): number {
	return secrets.size;
}
