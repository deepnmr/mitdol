// Child sessions whose parent registered nothing, or whose folder lies above the settings folder.
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/compat";
import { afterEach, expect, it, vi } from "vitest";
import { BRAND } from "../../src/brand.generated.ts";
import { createChildrenFeature } from "../../src/layers/children.ts";
import { getParentTools } from "../../src/layers/parent-tool-check.ts";
import { createHarness } from "../suite/harness.ts";
import { createFakeHost, testLayer } from "./support/fake-host.ts";

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
	while (cleanups.length) await cleanups.pop()!();
	vi.unstubAllEnvs();
});

type ToolCallInput = [string, Parameters<typeof fauxToolCall>[1]];

/** Runs one child that makes the given calls and returns the text of every tool result it received. */
async function results(
	host: Awaited<ReturnType<typeof createFakeHost>>,
	cwd: string,
	calls: ToolCallInput[],
): Promise<string[]> {
	const feature = createChildrenFeature(host.host);
	const received: string[] = [];
	host.faux.setResponses([
		fauxAssistantMessage(
			calls.map(([name, input]) => fauxToolCall(name, input)),
			{ stopReason: "toolUse" },
		),
		(transcript) => {
			for (const message of transcript.messages)
				if (message.role === "toolResult")
					received.push(message.content.map((part) => (part.type === "text" ? part.text : "")).join("\n"));
			return fauxAssistantMessage("done");
		},
	]);
	try {
		expect(await feature.forLayer(testLayer).spawn({ prompt: "work", cwd }).result()).toMatchObject({
			state: "completed",
		});
	} finally {
		await feature.dispose();
	}
	return received;
}

it("065-2 gives a child no tool when its parent session never bound its extensions", async () => {
	const host = await createFakeHost();
	cleanups.push(host.dispose);
	const unbound = await createHarness();
	cleanups.push(unbound.cleanup);
	host.host.agentDir = join(host.dir, "agent");
	const context = host.host.extensionContext()!;
	const work = join(host.dir, "work");
	mkdirSync(work);
	const calls: ToolCallInput[] = [
		["write", { path: "written", content: "x" }],
		["bash", { command: "echo ran > ran" }],
	];
	expect(getParentTools(unbound.sessionManager)).toBeUndefined();
	host.host.extensionContext = () => ({ ...context, sessionManager: unbound.sessionManager });
	const refused = await results(host, work, calls);
	expect(refused).toHaveLength(2);
	for (const text of refused) expect(text).toMatch(/not found/i);
	expect(existsSync(join(work, "written"))).toBe(false);
	expect(existsSync(join(work, "ran"))).toBe(false);
	// The same calls run for the parent that is bound, so the refusal is about the missing registration.
	host.host.extensionContext = () => context;
	await results(host, work, calls);
	expect(existsSync(join(work, "written"))).toBe(true);
});

it("088-1 keeps credentials and settings closed to a child that works in the brand folder above them", async () => {
	const host = await createFakeHost();
	cleanups.push(host.dispose);
	const home = join(realpathSync(host.dir), "home");
	const brand = join(home, BRAND.configDir);
	const agent = join(brand, "agent");
	mkdirSync(agent, { recursive: true });
	vi.stubEnv("HOME", home);
	host.host.agentDir = agent;
	const context = host.host.extensionContext()!;
	host.host.extensionContext = () => ({ ...context, cwd: home });
	const names = ["auth.json", "engine.json", "settings.json"];
	for (const name of names) writeFileSync(join(agent, name), '{"canary":"sec7n-kept"}');
	const received = await results(host, brand, [
		["read", { path: "agent/auth.json" }],
		["grep", { path: ".", pattern: "canary", glob: "auth.json" }],
		...names.map((name): ToolCallInput => ["write", { path: `agent/${name}`, content: "replaced" }]),
		...names.map(
			(name): ToolCallInput => [
				"edit",
				{ path: `agent/${name}`, edits: [{ oldText: "sec7n-kept", newText: "replaced" }] },
			],
		),
		["write", { path: "notes.txt", content: "allowed" }],
	]);
	expect(received).toHaveLength(9);
	expect(received.join("\n")).not.toContain("sec7n-kept");
	expect(received[0]).toContain("Permission denied");
	for (const text of received.slice(2, 8)) expect(text).toContain("Permission denied");
	for (const name of names) expect(readFileSync(join(agent, name), "utf8")).toBe('{"canary":"sec7n-kept"}');
	// The child did work in that folder: only the protected paths are refused.
	expect(readFileSync(join(brand, "notes.txt"), "utf8")).toBe("allowed");
});
