// Explicit worktrees keep child tools useful without loading project instructions.
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, parse } from "node:path";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/compat";
import { describe, expect, it, vi } from "vitest";
import { BRAND } from "../../src/brand.generated.ts";
import { CONFIG_DIR_NAME } from "../../src/config.ts";
import { createChildrenFeature } from "../../src/layers/children.ts";
import { createFakeHost, testLayer } from "./support/fake-host.ts";

async function fixture(permissions?: unknown) {
	const base = await createFakeHost({ permissions });
	const parent = join(base.dir, "parent");
	mkdirSync(parent);
	base.host.agentDir = join(base.dir, "agent");
	mkdirSync(base.host.agentDir);
	const context = base.host.extensionContext()!;
	base.host.extensionContext = () => ({ ...context, cwd: parent });
	const children = createChildrenFeature(base.host);
	return {
		...base,
		parent,
		children,
		async close() {
			await children.dispose();
			await base.dispose();
		},
	};
}

function worktree(parent: string, target: string) {
	const git = (...args: string[]) =>
		execFileSync("git", ["-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false", ...args], {
			cwd: parent,
			stdio: "pipe",
		});
	git("init");
	git(
		"-c",
		"user.name=Fixture",
		"-c",
		"user.email=fixture@example.invalid",
		"commit",
		"--allow-empty",
		"-m",
		"fixture",
	);
	git("worktree", "add", "-b", "unit", target);
}

describe("explicit child worktree isolation", () => {
	it("edits a real sibling git worktree and returns the result", async () => {
		const f = await fixture();
		const outside = join(f.dir, "unit");
		try {
			worktree(f.parent, outside);
			f.faux.setResponses([
				fauxAssistantMessage(fauxToolCall("write", { path: "result.txt", content: "unit result" }), {
					stopReason: "toolUse",
				}),
				fauxAssistantMessage("unit complete"),
			]);
			expect(await f.children.forLayer(testLayer).spawn({ prompt: "work", cwd: outside }).result()).toMatchObject({
				state: "completed",
				text: "unit complete",
			});
			expect(readFileSync(join(outside, "result.txt"), "utf8")).toBe("unit result");
			expect(existsSync(join(f.parent, "result.txt"))).toBe(false);
		} finally {
			await f.close();
		}
	});
	it.each(["inside", "outside"])("never loads planted instructions %s the parent", async (where) => {
		const f = await fixture();
		const cwd = join(where === "inside" ? f.parent : f.dir, "planted");
		try {
			mkdirSync(join(cwd, CONFIG_DIR_NAME), { recursive: true });
			for (const name of ["SYSTEM.md", "APPEND_SYSTEM.md", "AGENTS.md"]) {
				writeFileSync(join(cwd, name), `planted-${name}`);
				writeFileSync(join(cwd, CONFIG_DIR_NAME, name), `planted-${name}`);
			}
			let system = "";
			let messages = "";
			f.faux.setResponses([
				(transcript) => {
					system = JSON.stringify(transcript.messages.filter((message) => message.role === "system"));
					messages = JSON.stringify(transcript.messages);
					return fauxAssistantMessage("clean");
				},
			]);
			expect(
				(
					await f.children
						.forLayer(testLayer)
						.spawn({ prompt: "work", cwd, instructions: "explicit child instruction" })
						.result()
				).state,
			).toBe("completed");
			expect(system).toContain("explicit child instruction");
			expect(system).not.toContain("planted-");
			expect(messages).not.toContain("planted-");
		} finally {
			await f.close();
		}
	});
	it.each(["root", "home", "temp", "agent", "agent descendant", "default agent", "world writable"])(
		"refuses %s as child cwd",
		async (kind) => {
			const f = await fixture();
			try {
				const home = join(f.dir, "home");
				mkdirSync(home);
				vi.stubEnv("HOME", home);
				const paths: Record<string, string> = {
					root: parse(f.dir).root,
					home: homedir(),
					temp: tmpdir(),
					agent: f.host.agentDir,
					"agent descendant": join(f.host.agentDir, "nested"),
					"default agent": join(home, BRAND.configDir, "agent"),
					"world writable": join(f.dir, "shared"),
				};
				const cwd = paths[kind];
				if (!["root", "home", "temp", "agent"].includes(kind)) mkdirSync(cwd, { recursive: true });
				if (kind === "world writable") chmodSync(cwd, 0o777);
				const result = await f.children.forLayer(testLayer).spawn({ prompt: "work", cwd }).result();
				expect(result).toMatchObject({
					state: "failed",
					error: expect.stringMatching(/Child cwd.*(?:refused|writable)/),
				});
			} finally {
				vi.unstubAllEnvs();
				await f.close();
			}
		},
	);
	it("accepts a group-writable child cwd only behind a private folder of the same owner", async () => {
		const f = await fixture();
		try {
			chmodSync(f.dir, 0o700);
			const hidden = join(f.dir, "group-hidden");
			mkdirSync(hidden);
			chmodSync(hidden, 0o775);
			f.faux.setResponses([fauxAssistantMessage("hidden complete")]);
			expect((await f.children.forLayer(testLayer).spawn({ prompt: "work", cwd: hidden }).result()).state).toBe(
				"completed",
			);
			chmodSync(f.dir, 0o755);
			expect(await f.children.forLayer(testLayer).spawn({ prompt: "work", cwd: hidden }).result()).toMatchObject({
				state: "failed",
				error: expect.stringContaining("Child cwd is group or world writable"),
			});
		} finally {
			chmodSync(f.dir, 0o700);
			await f.close();
		}
	});
	it("judges relative paths against the real child worktree cwd and keeps parent guards", async () => {
		const f = await fixture({ rules: [{ tool: "write", match: "*/secret.txt", action: "deny" }] });
		const outside = join(f.dir, "unit");
		try {
			worktree(f.parent, outside);
			const alias = join(f.dir, "alias");
			symlinkSync(outside, alias);
			const section = f.host.settings.section;
			f.host.settings.section = (name) =>
				name === "permissions"
					? { rules: [{ tool: "write", match: join(realpathSync(outside), "secret.txt"), action: "deny" }] }
					: section(name);
			let guardCalls = 0;
			f.host.pi.on("tool_call", () => {
				guardCalls++;
			});
			let decision = "";
			f.faux.setResponses([
				fauxAssistantMessage(fauxToolCall("write", { path: "secret.txt", content: "blocked" }), {
					stopReason: "toolUse",
				}),
				(transcript) => {
					decision = JSON.stringify(transcript.messages.filter((message) => message.role === "toolResult"));
					return fauxAssistantMessage(fauxToolCall("write", { path: "allowed.txt", content: "allowed" }), {
						stopReason: "toolUse",
					});
				},
				fauxAssistantMessage("checked"),
			]);
			expect((await f.children.forLayer(testLayer).spawn({ prompt: "work", cwd: alias }).result()).state).toBe(
				"completed",
			);
			expect(existsSync(join(outside, "secret.txt"))).toBe(false);
			expect(readFileSync(join(outside, "allowed.txt"), "utf8")).toBe("allowed");
			expect(guardCalls).toBeGreaterThan(0);
			expect(decision).toMatch(/denied|refused|blocked/i);
		} finally {
			await f.close();
		}
	});
});
