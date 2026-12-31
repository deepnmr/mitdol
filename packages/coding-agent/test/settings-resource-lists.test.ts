import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CONFIG_DIR_NAME } from "../src/config.ts";
import { DefaultPackageManager } from "../src/core/package-manager.ts";
import { SettingsManager } from "../src/core/settings-manager.ts";

describe("resource settings that are no lists", () => {
	let cwd: string;
	let agentDir: string;
	let globalPath: string;
	let projectPath: string;

	beforeEach(() => {
		const dir = realpathSync(mkdtempSync(join(tmpdir(), "resource-lists-")));
		cwd = join(dir, "project");
		agentDir = join(dir, "agent");
		mkdirSync(join(cwd, CONFIG_DIR_NAME), { recursive: true });
		mkdirSync(join(agentDir, "prompts"), { recursive: true });
		writeFileSync(join(agentDir, "prompts", "hello.md"), "Hello");
		globalPath = join(agentDir, "settings.json");
		projectPath = join(cwd, CONFIG_DIR_NAME, "settings.json");
	});
	afterEach(() => rmSync(join(cwd, ".."), { recursive: true, force: true }));

	function messages(manager: SettingsManager): string[] {
		return manager.drainErrors().map(({ scope, error }) => `${scope}: ${error.message}`);
	}

	it.each([
		["extensions", { a: 1 }, '"extensions" must be a list of strings, not object; it is ignored'],
		["skills", { a: 1 }, '"skills" must be a list of strings, not object; it is ignored'],
		["prompts", "prompts", '"prompts" must be a list of strings, not string; it is ignored'],
		["themes", null, '"themes" must be a list of strings, not null; it is ignored'],
		["skills", ["ok", 1], '"skills" must be a list of strings, not a list whose entry 2 is no string; it is ignored'],
		["packages", { a: 1 }, '"packages" must be a list, not object; it is ignored'],
	])("reports %s: %j and resolves the other resources", async (name, value, message) => {
		writeFileSync(globalPath, JSON.stringify({ theme: "dark", [name]: value }));
		writeFileSync(projectPath, JSON.stringify({ [name]: value }));

		const settingsManager = SettingsManager.create(cwd, agentDir);

		expect(messages(settingsManager)).toEqual([`global: ${message}`, `project: ${message}`]);
		expect(settingsManager.getTheme()).toBe("dark");
		const { prompts } = await new DefaultPackageManager({ cwd, agentDir, settingsManager }).resolve();
		expect(prompts.map((prompt) => prompt.path)).toContain(join(agentDir, "prompts", "hello.md"));
	});

	it("keeps the value in the file when another setting is saved, and reports it again on reload", async () => {
		writeFileSync(globalPath, JSON.stringify({ skills: { a: 1 } }));
		const settingsManager = SettingsManager.create(cwd, agentDir);
		messages(settingsManager);

		settingsManager.setTheme("light");
		await settingsManager.flush();

		expect(JSON.parse(readFileSync(globalPath, "utf8"))).toEqual({ skills: { a: 1 }, theme: "light" });
		await settingsManager.reload();
		expect(messages(settingsManager)).toHaveLength(1);
	});

	it("still converts the old skills object", () => {
		writeFileSync(globalPath, JSON.stringify({ skills: { enableSkillCommands: false, customDirectories: ["x"] } }));
		const settingsManager = SettingsManager.create(cwd, agentDir);

		expect(messages(settingsManager)).toEqual([]);
		expect(settingsManager.getSkillPaths()).toEqual(["x"]);
		expect(settingsManager.getEnableSkillCommands()).toBe(false);
	});
});
