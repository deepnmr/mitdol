import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { ModelConfig } from "../../src/core/model-config.ts";
import { FileModelsStore } from "../../src/core/models-store.ts";
import { SettingsManager } from "../../src/core/settings-manager.ts";

it.each(["models.json", "models-store.json", "settings.json", "settings rewrite"])(
	"reports the location without quoting broken %s",
	async (file) => {
		const dir = mkdtempSync(join(tmpdir(), "settings-errors-"));
		try {
			const path = join(dir, file === "settings rewrite" ? "settings.json" : file);
			const prior = file === "settings rewrite" ? SettingsManager.create(dir, dir) : undefined;
			const content = '{\n"value": dummyPrivateValue98765}';
			writeFileSync(path, content);
			let message: string | undefined;
			if (file === "models.json") message = (await ModelConfig.load(path)).getError();
			else if (file === "models-store.json") {
				try {
					await new FileModelsStore(path).read("example");
				} catch (error) {
					message = String(error);
				}
			} else {
				const manager = prior ?? SettingsManager.create(dir, dir);
				if (prior) {
					manager.setTheme("dark");
					await manager.flush();
				}
				const problem = manager.drainErrors()[0];
				expect(problem?.path).toBe(path);
				message = problem?.error.message;
			}
			expect(message).not.toContain("dummy");
			expect(message).toMatch(/line 2, column 10\b/);
			expect(readFileSync(path, "utf8")).toBe(content);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	},
);
