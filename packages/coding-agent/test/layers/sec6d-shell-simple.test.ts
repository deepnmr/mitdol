// Shell restrictions must see the command a line continuation or a wrapper option hides.
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { ExtensionContext } from "../../src/core/extensions/types.ts";
import type { HostServices } from "../../src/layers/host-services.ts";
import { createPermissionGate } from "../../src/layers/permissions.ts";
import { restrictionTexts, simpleCommands } from "../../src/layers/shell-simple.ts";

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function shell(raw: unknown) {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), "shell-restrictions-")));
	dirs.push(dir);
	// Only the settings, startup hook and agent directory are used by the gate.
	const gate = createPermissionGate({
		agentDir: dir,
		settings: { section: () => raw, path: join(dir, "engine.json"), layers: { paths: [], trusted: [] } },
		onSessionStart() {},
	} as unknown as HostServices);
	const context = { cwd: dir, mode: "print", hasUI: false, sessionManager: {} } as unknown as ExtensionContext;
	return (command: string) =>
		gate.check({ type: "tool_call", toolCallId: "test", input: { command }, toolName: "bash" }, context);
}

describe("restrictions on hidden command names", () => {
	it("340-1 joins a line continuation before looking for the command", async () => {
		const check = shell({ rules: [{ tool: "bash", match: "rm *", action: "deny" }] });
		for (const command of ["r\\\nm -rf x", "r\\\r\nm -rf x", "echo a; r\\\nm x"]) {
			expect.soft((await check(command))?.block, JSON.stringify(command)).toBe(true);
		}
		expect(await check("echo a \\\n b")).toBeUndefined();
	});

	it("340-2 skips the value of a wrapper option and the operand after the options", async () => {
		const check = shell({ rules: [{ tool: "bash", match: "rm *", action: "deny" }] });
		for (const command of [
			"sudo -u root rm -rf x",
			"nice -n 5 rm x",
			"env -u A rm x",
			"timeout -s KILL 5 rm x",
			"ssh -p 22 host rm x",
			"sudo -u root env -u A nice -n 5 rm x",
		]) {
			expect.soft((await check(command))?.block, command).toBe(true);
		}
		// The word after an option that takes no value, and an argument of the wrapped command, are not commands.
		for (const command of ["sudo -n grep rm x", "timeout 5 grep rm file", "nice -n 5 grep rm file"]) {
			expect(await check(command), command).toBeUndefined();
		}
	});

	it("339-4 compares the spelling without quotes too", async () => {
		expect(restrictionTexts("git 'push' --for'c'e")).toContain("git push --force");
		const check = shell({ rules: [{ tool: "bash", match: "rm -rf *", action: "deny" }] });
		expect((await check("rm '-rf' x"))?.block).toBe(true);
		expect((await check("'rm' -rf x"))?.block).toBe(true);
	});
});

describe("patterned grants", () => {
	it("339-2 and 339-3 never treat sourcing or an upper-case wrapper as a simple command", async () => {
		for (const command of [". payload.sh", "source payload.sh", "ENV sh -c x", "XARGS rm", "SUDO ls"]) {
			expect(simpleCommands(command), command).toBeUndefined();
		}
		const check = shell({ default: "ask", rules: [{ tool: "bash", match: "?*", action: "allow" }] });
		expect((await check(". payload.sh"))?.block).toBe(true);
		expect(await check("ls src/*.ts")).toBeUndefined();
	});
});
