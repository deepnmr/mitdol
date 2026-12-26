// Product-aware main help and public environment names.
import { describe, expect, it, vi } from "vitest";
import { BRAND } from "../../src/brand.generated.ts";
import { printHelp } from "../../src/cli/args.ts";
import { APP_NAME, APP_PRODUCT_NAME } from "../../src/config.ts";

describe("product names in main help", () => {
	it("shows the engine command, product name and the environment names this brand reads", () => {
		const log = vi.spyOn(console, "log").mockImplementation(() => {});
		try {
			printHelp();
			const help = String(log.mock.calls.at(-1)?.[0]);
			expect(help).toContain(`${APP_NAME} update [source|self|${APP_NAME}]`);
			expect(help).toContain(`Update ${APP_PRODUCT_NAME}, extensions`);
			for (const suffix of [
				"CODING_AGENT_DIR",
				"CODING_AGENT_SESSION_DIR",
				"PACKAGE_DIR",
				"OFFLINE",
				"SELF_UPDATE_COMMAND",
				"SHARE_VIEWER_URL",
			]) {
				expect(help).toContain(`${BRAND.envPrefix}_${suffix}`);
			}
			if (BRAND.envPrefix !== "PI") {
				expect(help).not.toMatch(/\bPI_[A-Z_]+/);
				expect(help).not.toMatch(/(?<![A-Za-z.@/-])[Pp]i(?![A-Za-z./-])/);
			}
		} finally {
			log.mockRestore();
		}
	});
});
