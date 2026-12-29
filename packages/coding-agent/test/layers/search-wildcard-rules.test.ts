// A rule with a leading wildcard names no place: it takes files out of a search and does not refuse every folder.
// vitest: isolated (the layer host registers credential identities and process listeners)
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import type { ExtensionContext } from "../../src/core/extensions/types.ts";
import {
	createFindToolDefinition,
	createGrepToolDefinition,
	createLsToolDefinition,
} from "../../src/core/tools/index.ts";
import { loadEngineSettings } from "../../src/layers/engine-settings.ts";
import type { HostServices } from "../../src/layers/host-services.ts";
import { setParentTools } from "../../src/layers/parent-tool-check.ts";
import { createPermissionGate } from "../../src/layers/permissions.ts";
import { hostSession } from "./support/host-session.ts";

type Result = { content: { type: string; text?: string }[] };
const tools = ["grep", "find", "ls"] as const;

/** Every search passes the gate first and then the tool, as in a session. */
async function world(rules: { tool: string; match: string; action: string }[]) {
	const host = await hostSession([], { permissions: { rules } });
	const work = join(host.dir, "work");
	const settings = join(host.dir, "settings-of-the-gate");
	mkdirSync(work);
	mkdirSync(settings);
	writeFileSync(join(settings, "engine.json"), JSON.stringify({ permissions: { rules } }));
	const gate = createPermissionGate({
		settings: loadEngineSettings(settings),
		agentDir: settings,
		onSessionStart: () => {},
		emitOutput: () => {},
	} as unknown as HostServices);
	const ctx = host.session.extensionRunner.createToolContext("search", undefined);
	const search = async (tool: (typeof tools)[number], path: string): Promise<string> => {
		const input = tool === "ls" ? { path } : { path, pattern: tool === "grep" ? "marker" : "*" };
		const refused = await gate.check({ type: "tool_call", toolCallId: "search", toolName: tool, input }, {
			cwd: work,
			hasUI: false,
			mode: "print",
			ui: {},
		} as unknown as ExtensionContext);
		if (refused?.block) return `refused: ${refused.reason}`;
		const definition = {
			grep: createGrepToolDefinition,
			find: createFindToolDefinition,
			ls: createLsToolDefinition,
		}[tool](work);
		const result = (await definition.execute("s", input as never, undefined, undefined, ctx)) as Result;
		return result.content.map((part) => part.text).join("\n");
	};
	return { host, work, search };
}

for (const action of ["deny", "ask"])
	it.each(["read", "*", "each"])(
		`searches folders beside files that a leading wildcard keeps (${action}, rules for %s)`,
		async (tool) => {
			const names = tool === "each" ? [...tools] : [tool];
			const patterns = ["*/.env", "*/*.key", "*/.ssh/*"];
			const { host, work, search } = await world(
				names.flatMap((name) => patterns.map((match) => ({ tool: name, match, action }))),
			);
			try {
				mkdirSync(join(work, "deep", ".ssh"), { recursive: true });
				writeFileSync(join(work, "open.txt"), "marker plain");
				writeFileSync(join(work, ".env"), "marker hidden-one");
				writeFileSync(join(work, "deep", "server.key"), "marker hidden-two");
				writeFileSync(join(work, "deep", ".ssh", "id"), "marker hidden-three");
				symlinkSync(join(work, "deep", ".ssh"), join(work, "alias"));
				const kept = [
					join(work, ".env"),
					join(work, "deep", "server.key"),
					join(work, "deep", ".ssh"),
					join(work, "alias"),
				];
				for (const name of tools) {
					const found = await search(name, work);
					expect(found, name).toContain("open.txt");
					expect(found, name).not.toMatch(/hidden-|\.env|server\.key/);
					const below = await search(name, join(work, "deep"));
					expect(below, name).not.toMatch(/^refused|hidden-|server\.key/);
					for (const place of kept) expect(await search(name, place), `${name} ${place}`).toMatch(/^refused/);
				}
			} finally {
				await host.close();
			}
		},
	);

it("still refuses folders that a wildcard rule covers, and folders above a place that a rule names", async () => {
	for (const match of ["*", "*/work*", "*/work/*"]) {
		const { host, work, search } = await world([{ tool: "read", match, action: "deny" }]);
		try {
			for (const name of tools) expect(await search(name, work), `${match} ${name}`).toMatch(/^refused/);
		} finally {
			await host.close();
		}
	}
	const { host, search } = await world([{ tool: "read", match: "/private/*", action: "deny" }]);
	try {
		for (const name of tools) expect(await search(name, "/"), name).toMatch(/^refused/);
	} finally {
		await host.close();
	}
});

it("refuses as before when another tool took the name of a search, because nothing filters its results", async () => {
	const { host, work } = await world([]);
	try {
		const settings = join(host.dir, "settings-of-the-gate");
		const rules = [{ tool: "read", match: "*/.env", action: "deny" }];
		writeFileSync(join(settings, "engine.json"), JSON.stringify({ permissions: { rules } }));
		const gate = createPermissionGate({
			settings: loadEngineSettings(settings),
			agentDir: settings,
			onSessionStart: () => {},
			emitOutput: () => {},
		} as unknown as HostServices);
		const sessionManager = {};
		setParentTools(sessionManager, { check: async () => undefined, overrides: () => ["grep"] });
		const blocked = async (toolName: string) =>
			(
				await gate.check({ type: "tool_call", toolCallId: "s", toolName, input: { path: work, pattern: "x" } }, {
					cwd: work,
					hasUI: false,
					mode: "print",
					ui: {},
					sessionManager,
				} as unknown as ExtensionContext)
			)?.block === true;
		expect([await blocked("grep"), await blocked("find")]).toEqual([true, false]);
	} finally {
		await host.close();
	}
});
