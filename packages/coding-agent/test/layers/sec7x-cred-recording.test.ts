// A conversation that stops being recorded is reported on screen, and linked folders keep recording quietly.
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Container } from "@earendil-works/pi-tui";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ENV_AGENT_DIR } from "../../src/config.ts";
import type { AgentSession } from "../../src/core/agent-session.ts";
import { AuthStorage } from "../../src/core/auth-storage.ts";
import { ModelRuntime } from "../../src/core/model-runtime.ts";
import { createAgentSession } from "../../src/core/sdk.ts";
import { SessionManager } from "../../src/core/session-manager.ts";
import { takeAuthPermissionWarnings } from "../../src/layers/auth-permissions.ts";
import { toProviderConfig } from "../../src/layers/scripted-provider.ts";
import { InteractiveMode } from "../../src/modes/interactive/interactive-mode.ts";
import { initTheme } from "../../src/modes/interactive/theme/theme.ts";

let dir: string;
let cleanups: (() => unknown)[];
beforeEach(() => {
	dir = fs.mkdtempSync(join(tmpdir(), "cred-recording-"));
	cleanups = [];
	takeAuthPermissionWarnings();
});
afterEach(async () => {
	for (const cleanup of cleanups.reverse()) await cleanup();
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
	takeAuthPermissionWarnings();
	fs.rmSync(dir, { recursive: true, force: true });
});

/** A real session of the offline provider; `beforeReply` runs while the model is answering. */
async function openSession(beforeReply: (text: string, file: string) => void = () => {}): Promise<AgentSession> {
	const runtime = await ModelRuntime.create({
		credentials: AuthStorage.inMemory(),
		modelsPath: join(dir, "models.json"),
	});
	cleanups.push(() => runtime.dispose());
	const manager = SessionManager.create(dir);
	runtime.registerProvider(
		"offline",
		toProviderConfig({
			kind: "scripted",
			models: [{ id: "local" }],
			respond(request) {
				beforeReply(request.lastText, manager.getSessionFile()!);
				return { kind: "message", text: `answer to ${request.lastText}` };
			},
		}),
	);
	const { session } = await createAgentSession({
		cwd: dir,
		model: runtime.getModel("offline", "local")!,
		modelRuntime: runtime,
		sessionManager: manager,
	});
	cleanups.push(() => session.dispose());
	return session;
}

/** Runs the interactive loop on the given inputs and returns what its chat area shows. */
async function typeInteractively(session: AgentSession, inputs: string[]): Promise<string> {
	initTheme();
	vi.stubEnv("PI_OFFLINE", "1");
	vi.stubEnv("PI_SKIP_VERSION_CHECK", "1");
	const chatContainer = new Container();
	const mode = Object.create(InteractiveMode.prototype, {
		session: { value: session },
		chatContainer: { value: chatContainer },
		ui: { value: { requestRender: () => {} } },
		options: { value: {} },
		keybindings: { value: { getLoadError: () => undefined } },
		init: { value: async () => {} },
		checkForPackageUpdates: { value: async () => [] },
		checkTmuxKeyboardSetup: { value: async () => undefined },
		maybeWarnAboutAnthropicSubscriptionAuth: { value: async () => {} },
		getUserInput: {
			value: async () => {
				const input = inputs.shift();
				if (input === undefined) throw new Error("no more input");
				return input;
			},
		},
	}) as InteractiveMode;
	await expect(mode.run()).rejects.toThrow("no more input");
	return chatContainer
		.render(400)
		.map((line) => line.trim())
		.join("\n");
}

it("5a shows at once on the interactive screen that recording stopped when a link replaces the session file", async () => {
	vi.stubEnv(ENV_AGENT_DIR, join(dir, "agent"));
	const other = join(dir, "other.txt");
	fs.writeFileSync(other, "untouched");
	const session = await openSession((text, file) => {
		if (text !== "second") return;
		fs.rmSync(file);
		fs.symlinkSync(other, file);
	});
	const screen = await typeInteractively(session, ["first", "second"]);
	expect(screen).toContain("no longer being saved");
	expect(screen).toContain("replaced by a link");
	expect(screen).toContain(session.sessionFile);
	expect(fs.readFileSync(other, "utf8")).toBe("untouched");
});

it.each([
	["the sessions folder", "agent", "agent/sessions"],
	["the home folder", "home/.agent", "home"],
])("5a keeps recording without a warning when %s is a link from the start", async (_name, agent, linked) => {
	const real = join(dir, "real");
	fs.mkdirSync(real, { mode: 0o700 });
	const link = join(dir, linked);
	fs.mkdirSync(join(link, ".."), { recursive: true, mode: 0o700 });
	fs.symlinkSync(real, link);
	vi.stubEnv(ENV_AGENT_DIR, join(dir, agent));
	const session = await openSession();
	expect(await typeInteractively(session, ["first", "second"])).toBe("");
	const file = session.sessionFile!;
	expect(file.startsWith(link)).toBe(true);
	expect(fs.realpathSync(file).startsWith(fs.realpathSync(real))).toBe(true);
	const saved = fs.readFileSync(file, "utf8");
	for (const text of ["first", "answer to first", "second", "answer to second"]) expect(saved).toContain(`"${text}"`);
	expect(SessionManager.open(file).getEntries()).toHaveLength(session.sessionManager.getEntries().length);
	expect(takeAuthPermissionWarnings()).toEqual([]);
});
