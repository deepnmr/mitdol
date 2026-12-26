// Child sessions inherit only trusted folders, known tools, and labeled dialogs.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/compat";
import { describe, expect, it, vi } from "vitest";
import { CONFIG_DIR_NAME } from "../../src/config.ts";
import { AgentSession } from "../../src/core/agent-session.ts";
import { createChildrenFeature } from "../../src/layers/children.ts";
import { createFakeHost, testLayer } from "./support/fake-host.ts";

describe("child capability boundaries", () => {
	it("allows explicit private temporary folders without their planted instructions", async () => {
		const fixture = await createFakeHost();
		fixture.host.agentDir = join(fixture.dir, "agent-settings");
		const foreign = mkdtempSync(join(tmpdir(), "sec5x-foreign-"));
		const children = createChildrenFeature(fixture.host);
		let called = false;
		try {
			writeFileSync(join(foreign, "SYSTEM.md"), "planted-system-text");
			writeFileSync(join(foreign, "AGENTS.md"), "planted-context-text");
			mkdirSync(join(foreign, CONFIG_DIR_NAME));
			writeFileSync(join(foreign, CONFIG_DIR_NAME, "SYSTEM.md"), "planted-system-text");
			writeFileSync(join(foreign, CONFIG_DIR_NAME, "APPEND_SYSTEM.md"), "planted-append-text");
			fixture.faux.setResponses([
				() => {
					called = true;
					return fauxAssistantMessage("done");
				},
			]);
			const result = await children.forLayer(testLayer).spawn({ prompt: "run", cwd: foreign }).result();
			expect(result.state).toBe("completed");
			expect(called).toBe(true);
		} finally {
			await children.dispose();
			await fixture.dispose();
			rmSync(foreign, { recursive: true, force: true });
		}
	});
	it("rejects concurrency above 32", async () => {
		const fixture = await createFakeHost({ limit: 33 });
		try {
			expect(() => createChildrenFeature(fixture.host)).toThrow("1 and 32");
		} finally {
			await fixture.dispose();
		}
	});
	it("gives no tools when the parent tool registry is unavailable", async () => {
		const fixture = await createFakeHost();
		fixture.host.agentDir = join(fixture.dir, "agent-settings");
		const parent = fixture.host.extensionContext()!;
		fixture.host.extensionContext = () => ({ ...parent, sessionManager: new Proxy(parent.sessionManager, {}) });
		const children = createChildrenFeature(fixture.host);
		let names: string[] = [];
		const original = AgentSession.prototype.bindExtensions;
		vi.spyOn(AgentSession.prototype, "bindExtensions").mockImplementation(async function (
			this: AgentSession,
			options,
		) {
			names = this.getActiveToolNames();
			return original.call(this, options);
		});
		try {
			expect((await children.forLayer(testLayer).spawn({ prompt: "run" }).result()).state).toBe("completed");
			expect(names).toEqual([]);
		} finally {
			vi.restoreAllMocks();
			await children.dispose();
			await fixture.dispose();
		}
	});
	it("labels and cleans notifications and diagnoses each inactive method once per child", async () => {
		const notify = vi.fn();
		const fixture = await createFakeHost({ ui: { notify, getEditorText: () => "parent draft" } });
		fixture.host.agentDir = join(fixture.dir, "agent-settings");
		const children = createChildrenFeature(fixture.host);
		const original = AgentSession.prototype.bindExtensions;
		let text: string | undefined;
		vi.spyOn(AgentSession.prototype, "bindExtensions").mockImplementation(async function (
			this: AgentSession,
			options,
		) {
			options?.uiContext?.notify(`notice\x07\u202e${"x".repeat(9000)}`);
			options?.uiContext?.setStatus("one", "ignored");
			options?.uiContext?.setStatus("two", "ignored");
			options?.uiContext?.setTitle("ignored");
			text = options?.uiContext?.getEditorText();
			return original.call(this, options);
		});
		try {
			await children.forLayer(testLayer).spawn({ prompt: "run", title: "worker" }).result();
			expect(notify).toHaveBeenCalledWith(expect.stringMatching(/^worker: notice/), undefined);
			const message = String(notify.mock.calls[0][0]);
			expect(message).not.toMatch(/[\x07\u202e]/);
			expect(message.length).toBeLessThanOrEqual(8000);
			const errors = fixture.errors.map(String);
			expect(errors.filter((error) => error.includes("setStatus"))).toHaveLength(1);
			expect(errors.filter((error) => error.includes("setTitle"))).toHaveLength(1);
			expect(text).toBe("");
		} finally {
			vi.restoreAllMocks();
			await children.dispose();
			await fixture.dispose();
		}
	});
});
