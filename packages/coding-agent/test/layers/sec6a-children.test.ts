// Child failures and teardown errors must settle results and release scheduling capacity.
import { existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { AgentSession } from "../../src/core/agent-session.ts";
import { createChildrenFeature } from "../../src/layers/children.ts";
import { createFakeHost, testLayer } from "./support/fake-host.ts";

describe("round 6 child settlement", () => {
	it("refuses case aliases of the agent settings directory on case-insensitive filesystems", async () => {
		const fixture = await createFakeHost();
		fixture.host.agentDir = join(fixture.dir, "Agent-Settings");
		mkdirSync(fixture.host.agentDir);
		const children = createChildrenFeature(fixture.host);
		try {
			const alias = join(dirname(fixture.host.agentDir), "AGENT-SETTINGS");
			if (!existsSync(alias)) return;
			const result = await children.forLayer(testLayer).spawn({ prompt: "run", cwd: alias }).result();
			expect(result.state).toBe("failed");
			expect(result.error).toContain("settings folder");
		} finally {
			await children.dispose();
			await fixture.dispose();
		}
	});
	it("records an empty thrown error as failed rather than completed", async () => {
		const fixture = await createFakeHost();
		fixture.host.agentDir = `${fixture.dir}/agent-settings`;
		const children = createChildrenFeature(fixture.host);
		const prompt = vi.spyOn(AgentSession.prototype, "prompt").mockRejectedValueOnce(new Error(""));
		try {
			const result = await children.forLayer(testLayer).spawn({ prompt: "run" }).result();
			expect(result.state).toBe("failed");
			expect(result.error).toBeTruthy();
		} finally {
			prompt.mockRestore();
			await children.dispose();
			await fixture.dispose();
		}
	});
	it("settles results before teardown and releases the slot when teardown throws", async () => {
		const fixture = await createFakeHost({ limit: 1 });
		fixture.host.agentDir = `${fixture.dir}/agent-settings`;
		const children = createChildrenFeature(fixture.host);
		const original = AgentSession.prototype.dispose;
		const dispose = vi.spyOn(AgentSession.prototype, "dispose").mockImplementationOnce(function (this: AgentSession) {
			original.call(this);
			throw new Error("teardown failed");
		});
		try {
			const first = children.forLayer(testLayer).spawn({ prompt: "first" });
			const second = children.forLayer(testLayer).spawn({ prompt: "second" });
			expect((await first.result()).state).toBe("completed");
			expect((await second.result()).state).toBe("completed");
			expect(fixture.errors.map(String)).toContain("Error: teardown failed");
		} finally {
			dispose.mockRestore();
			await children.dispose();
			await fixture.dispose();
		}
	}, 1000);
	it("releases scheduling capacity when the running ledger update fails", async () => {
		const fixture = await createFakeHost({ limit: 1 });
		fixture.host.agentDir = `${fixture.dir}/agent-settings`;
		const children = createChildrenFeature(fixture.host);
		const update = vi.spyOn(fixture.ledger, "update").mockImplementationOnce(() => {
			throw new Error("ledger unavailable");
		});
		try {
			const first = children.forLayer(testLayer).spawn({ prompt: "first" });
			const second = children.forLayer(testLayer).spawn({ prompt: "second" });
			expect((await first.result()).state).toBe("failed");
			expect((await second.result()).state).toBe("completed");
		} finally {
			update.mockRestore();
			await children.dispose();
			await fixture.dispose();
		}
	}, 1000);
	it("cleans child dialog arguments and preserves original select results", async () => {
		const select = vi.fn(async (_title: string, options: string[]) => options[0]);
		const confirm = vi.fn(async () => true);
		const input = vi.fn(async () => undefined);
		const fixture = await createFakeHost({ ui: { select, confirm, input } });
		fixture.host.agentDir = `${fixture.dir}/agent-settings`;
		const children = createChildrenFeature(fixture.host);
		const original = AgentSession.prototype.bindExtensions;
		let selected: string | undefined;
		const bind = vi.spyOn(AgentSession.prototype, "bindExtensions").mockImplementation(async function (
			this: AgentSession,
			options,
		) {
			selected = await options!.uiContext!.select("ask\x1b[2J", ["choice\x07"]);
			await options!.uiContext!.confirm("confirm\x07", "message\x1b[2J");
			await options!.uiContext!.input("input\x07", "placeholder\x1b[2J");
			return original.call(this, options);
		});
		try {
			await children.forLayer(testLayer).spawn({ prompt: "run", title: "worker" }).result();
			expect(select.mock.calls[0]![0]).toMatch(/^worker: ask/);
			expect(select.mock.calls[0]![0]).not.toContain("\x1b");
			expect(select.mock.calls[0]![1]).toEqual(["choice"]);
			expect(selected).toBe("choice\x07");
			expect(confirm).toHaveBeenCalledWith(
				"worker: confirm",
				expect.not.stringContaining("\x1b"),
				expect.anything(),
			);
			expect(input).toHaveBeenCalledWith("worker: input", expect.not.stringContaining("\x1b"), expect.anything());
		} finally {
			bind.mockRestore();
			await children.dispose();
			await fixture.dispose();
		}
	});
});
