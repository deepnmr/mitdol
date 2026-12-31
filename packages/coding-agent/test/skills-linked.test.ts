import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DefaultPackageManager } from "../src/core/package-manager.ts";
import { SettingsManager } from "../src/core/settings-manager.ts";
import { loadSkillsFromDir } from "../src/core/skills.ts";

describe.skipIf(process.platform === "win32")("linked skills", () => {
	let dir: string;
	let agentDir: string;
	let skillsDir: string;

	beforeEach(() => {
		dir = realpathSync(mkdtempSync(join(tmpdir(), "skills-linked-")));
		agentDir = join(dir, "agent");
		skillsDir = join(agentDir, "skills");
		mkdirSync(skillsDir, { recursive: true });
	});
	afterEach(() => rmSync(dir, { recursive: true, force: true }));

	function writeSkill(path: string): void {
		mkdirSync(path, { recursive: true });
		writeFileSync(join(path, "SKILL.md"), "---\nname: a-skill\ndescription: A skill\n---\nContent");
	}

	/** Skill files found by both walks (the loader and the package manager), relative to the skills folder. */
	async function found(): Promise<{ loaded: string[]; resolved: string[] }> {
		const manager = new DefaultPackageManager({
			cwd: join(dir, "project"),
			agentDir,
			settingsManager: SettingsManager.inMemory(),
		});
		const { skills } = await manager.resolve();
		const paths = (files: string[]) => files.map((file) => relative(skillsDir, file)).sort();
		return {
			loaded: paths(loadSkillsFromDir({ dir: skillsDir, source: "test" }).skills.map((skill) => skill.filePath)),
			resolved: paths(
				skills.filter((skill) => skill.enabled && skill.path.startsWith(skillsDir)).map((skill) => skill.path),
			),
		};
	}

	it("are found although git ignores the link", async () => {
		writeSkill(join(dir, "elsewhere", "foo"));
		writeSkill(join(skillsDir, "venv", "bad"));
		writeFileSync(join(dir, "elsewhere", "note.md"), "---\nname: note\ndescription: A note\n---\nContent");
		writeFileSync(join(skillsDir, ".gitignore"), "foo\nnote.md\nvenv\n");
		symlinkSync(join(dir, "elsewhere", "foo"), join(skillsDir, "foo"));
		symlinkSync(join(dir, "elsewhere", "note.md"), join(skillsDir, "note.md"));

		const expected = ["foo/SKILL.md", "note.md"];
		expect(await found()).toEqual({ loaded: expected, resolved: expected });
	});

	it("are subject to the ignore files behind the link only", async () => {
		const pack = join(dir, "pack");
		writeSkill(join(pack, "kept"));
		writeSkill(join(pack, "draft"));
		writeFileSync(join(pack, ".gitignore"), "draft\n");
		writeFileSync(join(skillsDir, ".gitignore"), "kept\n");
		symlinkSync(pack, join(skillsDir, "pack"));

		expect(await found()).toEqual({ loaded: ["pack/kept/SKILL.md"], resolved: ["pack/kept/SKILL.md"] });
	});

	it("do not lead around in circles", async () => {
		const other = join(dir, "other");
		writeSkill(join(skillsDir, "own"));
		writeSkill(join(other, "theirs"));
		writeFileSync(join(skillsDir, ".gitignore"), "self\n");
		symlinkSync(skillsDir, join(skillsDir, "self"));
		symlinkSync(other, join(skillsDir, "other"));
		symlinkSync(other, join(other, "again"));

		const expected = ["other/theirs/SKILL.md", "own/SKILL.md"];
		expect(await found()).toEqual({ loaded: expected, resolved: expected });
	});
});
