// Share uploads use redacted exports and respect the disabled upstream gateway.
// vitest: isolated (the secret set is module state)
import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { expect, it, vi } from "vitest";
import { BRAND } from "../../src/brand.generated.ts";
import { exportSessionToHtml } from "../../src/core/export-html/index.ts";
import { SessionManager } from "../../src/core/session-manager.ts";
import { registerSecret } from "../../src/layers/secrets.ts";
import { exportSessionForShare, shareSession } from "../../src/modes/interactive/session-share.ts";
import { initTheme } from "../../src/modes/interactive/theme/theme.ts";

const children = vi.hoisted(() => ({ spawn: vi.fn(), spawnSync: vi.fn(() => ({ status: 0 })) }));
vi.mock("node:child_process", () => children);

it("uploads redacted HTML to gh without querying Radius and redacts JSONL metadata", async () => {
	const dir = mkdtempSync(join(tmpdir(), "share-redaction-"));
	const secret = "share-canary-0123456789abcdef";
	registerSecret(secret);
	initTheme();
	const manager = SessionManager.create(dir, join(dir, "sessions"));
	manager.appendMessage({ role: "user", content: secret, timestamp: Date.now() });
	const getProvider = vi.fn(() => {
		throw new Error("disabled gateway queried");
	});
	const session = {
		sessionManager: manager,
		state: { systemPrompt: secret, tools: [] },
		settingsManager: { getSessionShareDestination: () => "auto" },
		modelRuntime: { getProvider },
		exportToHtml: (file: string) => exportSessionToHtml(manager, undefined, { outputPath: file }),
	};
	let upload = "";
	children.spawn.mockImplementation((_command, args: string[]) => {
		upload = readFileSync(args.at(-1)!, "utf8");
		const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough() });
		queueMicrotask(() => {
			child.stdout.end("https://gist.github.com/test/redacted\n");
			child.emit("close", 0);
		});
		return child;
	});
	try {
		expect(BRAND.services.upstreamGateway).toBe(false);
		const jsonl = join(dir, "share.jsonl");
		exportSessionForShare(jsonl, session as never);
		expect(readFileSync(jsonl, "utf8")).not.toContain(secret);
		const errors: string[] = [];
		await shareSession({
			session,
			ui: { setFocus() {}, requestRender() {} },
			editorContainer: { clear() {}, addChild() {} },
			editor: {},
			showStatus() {},
			showError: (message: string) => errors.push(message),
		} as never);
		expect(errors).toEqual([]);
		expect(getProvider).not.toHaveBeenCalled();
		expect(upload).not.toContain(secret);
		const encoded = /<script id="session-data" type="application\/json">([A-Za-z0-9+/=]+)<\/script>/.exec(
			upload,
		)?.[1];
		expect(encoded).toBeDefined();
		expect(Buffer.from(encoded!, "base64").toString("utf8")).not.toContain(secret);
		expect(JSON.stringify(manager.getEntries())).toContain(secret);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

it("rejects forced Radius sharing without inspecting credentials", async () => {
	const errors: string[] = [];
	await shareSession({
		session: {
			sessionManager: { getSessionId: () => "id", getCwd: () => ".", getBranch: () => [] },
			state: { systemPrompt: "", tools: [] },
			settingsManager: { getSessionShareDestination: () => "radius" },
		},
		showError: (message: string) => errors.push(message),
	} as never);
	expect(errors).toEqual(["Radius sharing is disabled in this build."]);
});
