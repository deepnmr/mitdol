// Product-aware package help and self target selection without update side effects.
import { describe, expect, it, vi } from "vitest";
import { BRAND } from "../../src/brand.generated.ts";
import { APP_NAME, APP_PRODUCT_NAME, ENGINE_NAME } from "../../src/config.ts";
import { SettingsManager } from "../../src/core/settings-manager.ts";
import { handlePackageCommand } from "../../src/package-manager-cli.ts";

describe("product names in package commands", () => {
	it("shows the active command and display name without advertising the upstream alias", async () => {
		const log = vi.spyOn(console, "log").mockImplementation(() => {});
		try {
			expect(await handlePackageCommand(["update", "--help"])).toBe(true);
			const help = String(log.mock.calls.at(-1)?.[0]);
			expect(help).toContain(`${APP_NAME} update [source|self|${APP_NAME}]`);
			expect(help).toContain(`Update ${APP_PRODUCT_NAME}, installed packages`);
			expect(help).toContain("npm:<name>");
			if (BRAND.name !== "pi") expect(help).not.toMatch(/(?<![A-Za-z.@/-])[Pp]i(?![A-Za-z./-])/);
		} finally {
			log.mockRestore();
		}
	});

	it.each(["self", "pi", APP_NAME, ENGINE_NAME])("accepts %s as a self target", async (target) => {
		// A package target conflicts with --self before loading settings. Stop at that boundary to avoid I/O.
		const boundary = new Error("self target reached settings");
		const settings = vi.spyOn(SettingsManager, "create").mockImplementation(() => {
			throw boundary;
		});
		try {
			await expect(handlePackageCommand(["update", target, "--self"])).rejects.toBe(boundary);
		} finally {
			settings.mockRestore();
		}
	});
});
