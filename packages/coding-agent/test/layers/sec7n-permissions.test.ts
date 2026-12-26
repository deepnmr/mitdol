// Permission rules against the exact call texts a review described.
import {
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	realpathSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONFIG_DIR_NAME } from "../../src/config.ts";
import type { ExtensionContext } from "../../src/core/extensions/types.ts";
import {
	createEditTool,
	createFindTool,
	createGrepTool,
	createLsTool,
	createReadTool,
	createWriteTool,
} from "../../src/core/tools/index.ts";
import type { HostServices } from "../../src/layers/host-services.ts";
import { createPermissionGate } from "../../src/layers/permissions.ts";

let dir: string;
beforeEach(() => {
	dir = realpathSync(mkdtempSync(join(tmpdir(), "sec7n-permissions-")));
	vi.stubEnv("HOME", dir);
	for (const name of ["agent", "project", "outside"]) mkdirSync(join(dir, name));
});
afterEach(() => {
	vi.unstubAllEnvs();
	rmSync(dir, { recursive: true, force: true });
});
function checker(raw: unknown) {
	const agentDir = join(dir, "agent");
	const gate = createPermissionGate({
		agentDir,
		settings: { section: () => raw, path: join(agentDir, "engine.json"), layers: { paths: [], trusted: [] } },
		onSessionStart() {},
	} as unknown as HostServices);
	const context = { cwd: join(dir, "project"), mode: "print", hasUI: false } as unknown as ExtensionContext;
	return (toolName: string, input: Record<string, unknown>) =>
		gate.check({ type: "tool_call", toolCallId: "sec7n", toolName, input }, context);
}

describe("142-1 an allow rule on the project does not reach outside it", () => {
	it.each(["ask", "deny"])("through links or parent segments, with default %s", async (fallback) => {
		writeFileSync(join(dir, "outside", "file"), "text");
		writeFileSync(join(dir, "project", "own"), "text");
		symlinkSync(join(dir, "outside", "file"), join(dir, "project", "link"));
		symlinkSync(join(dir, "outside"), join(dir, "project", "folder"));
		const allow = { tool: "*", match: join(dir, "project", "*"), action: "allow" };
		for (const raw of [
			{ default: fallback, rules: [allow] },
			{ default: "allow", rules: [{ tool: "*", match: `${dir}/*`, action: fallback }, allow] },
			{ default: "allow", rules: [{ tool: "*", match: `${dir}/outside*`, action: fallback }, allow] },
		]) {
			const check = checker(raw);
			for (const tool of ["read", "write", "edit"]) {
				for (const path of [
					"link",
					"folder/file",
					"folder/new",
					"../outside/file",
					join(dir, "project", "..", "outside", "file"),
				])
					expect((await check(tool, { path }))?.block, `${tool} ${path}`).toBe(true);
			}
		}
		const check = checker({ default: fallback, rules: [allow] });
		expect(await check("read", { path: "own" })).toBeUndefined();
	});
});

it("147-1 still applies match rules to a shell call that contains no command", async () => {
	for (const tool of ["bash", "powershell"]) {
		for (const action of ["deny", "ask"]) {
			const check = checker({ default: "allow", rules: [{ tool, match: "*", action }] });
			for (const command of ["", "  ", ">/dev/null", "FOO=1"])
				expect((await check(tool, { command }))?.reason, `${tool} ${command}`).toContain(`(${action})`);
		}
	}
});

it("151-1 no file tool replaces a settings or instruction folder", async () => {
	const folders = [join(dir, "project", CONFIG_DIR_NAME), join(dir, "project", ".agents"), join(dir, "agent")];
	const cwd = join(dir, "project");
	for (const folder of folders) {
		mkdirSync(folder, { recursive: true });
		writeFileSync(join(folder, "settings.json"), "keep");
		await expect(createWriteTool(cwd).execute("w", { path: folder, content: "new" })).rejects.toThrow();
		await expect(
			createEditTool(cwd).execute("e", { path: folder, edits: [{ oldText: "keep", newText: "new" }] }),
		).rejects.toThrow();
		expect(readdirSync(folder)).toEqual(["settings.json"]);
		expect(readFileSync(join(folder, "settings.json"), "utf8")).toBe("keep");
	}
});

it.each([
	["161-1", "*rm -rf*", "echo ok\nrm -rf /"],
	["161-1", "*rm -rf*", "echo ok\r\nrm -rf /"],
	["161-1", "*.env*", "cat \\\n.env"],
	["161-1", "*.env*", "cat <<X\n.env\nX"],
	["246-1", "*--force*", "git push origin main \\\n--force"],
	["246-1", "*--force*", "git status\ngit push --force"],
	["246-1", "*", "git status\ngit push"],
])("%s a line break does not hide a command from the deny rule %s: %j", async (_id, match, command) => {
	const check = checker({
		default: "allow",
		rules: [
			{ tool: "bash", action: "allow" },
			{ tool: "bash", match, action: "deny" },
		],
	});
	expect((await check("bash", { command }))?.reason).toContain("(deny)");
});

describe("162-2 a target under another key", () => {
	it("is never used by the built-in file tools", async () => {
		const cwd = join(dir, "project");
		const secret = join(dir, "outside", "secret.txt");
		writeFileSync(secret, "hidden marker");
		writeFileSync(join(cwd, "benign.txt"), "benign marker");
		const other = { file_path: secret, filePath: secret, destination: secret, directory: join(dir, "outside") };
		const text = (result: { content: { type: string; text?: string }[] }) =>
			result.content.map((part) => part.text).join("\n");
		const read = { path: "benign.txt", ...other };
		expect(text(await createReadTool(cwd).execute("r", read))).toContain("benign marker");
		// The listing tools take the working folder when there is no path at all.
		for (const path of [{ path: "." }, {}]) {
			const grep = text(await createGrepTool(cwd).execute("g", { pattern: "marker", ...path, ...other }));
			const find = text(await createFindTool(cwd).execute("f", { pattern: "*.txt", ...path, ...other }));
			const ls = text(await createLsTool(cwd).execute("l", { ...path, ...other }));
			for (const result of [grep, find, ls]) {
				expect(result).toContain("benign.txt");
				expect(result).not.toMatch(/secret|hidden/);
			}
		}
		const edits = [{ oldText: "benign", newText: "edited" }];
		await createEditTool(cwd).execute("e", { path: "benign.txt", edits, ...other });
		expect(readFileSync(join(cwd, "benign.txt"), "utf8")).toBe("edited marker");
		await createWriteTool(cwd).execute("w", { path: "benign.txt", content: "written", ...other });
		expect(readFileSync(join(cwd, "benign.txt"), "utf8")).toBe("written");
		expect(readFileSync(secret, "utf8")).toBe("hidden marker");
	});
});

it("173-1 refuses to create a credential file through a dangling link", async () => {
	const check = checker({ default: "allow" });
	for (const [index, name] of ["models.json", "mcp-auth.json", "auth.json", "opened-tokens/new.token"].entries()) {
		const link = `link-${index}`;
		symlinkSync(join(dir, "agent", name), join(dir, "project", link));
		for (const tool of ["write", "edit"])
			expect((await check(tool, { path: link }))?.reason, `${tool} ${name}`).toContain("protected engine path");
	}
	expect(await check("write", { path: "ordinary" })).toBeUndefined();
});
