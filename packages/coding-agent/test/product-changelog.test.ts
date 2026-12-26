import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Container, Text } from "@earendil-works/pi-tui";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { BRAND } from "../src/brand.generated.ts";
import { VERSION } from "../src/config.ts";
import { InMemorySettingsStorage, SettingsManager } from "../src/core/settings-manager.ts";
import { InteractiveMode } from "../src/modes/interactive/interactive-mode.ts";
import { initTheme } from "../src/modes/interactive/theme/theme.ts";
import { stripAnsi } from "../src/utils/ansi.ts";

let root: string;
let settingsManager: SettingsManager;
const prototype = InteractiveMode.prototype as unknown as {
	getChangelogForDisplay(): string | undefined;
	handleChangelogCommand(): void;
};

beforeAll(() => initTheme("dark"));
beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "product-changelog-"));
	vi.stubEnv("PI_PACKAGE_DIR", root);
	mkdirSync(join(root, "docs"));
	writeFileSync(join(root, "CHANGELOG.md"), "## [99.0.0]\nUpstream feature");
	settingsManager = SettingsManager.fromStorage(new InMemorySettingsStorage());
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function startup() {
	return prototype.getChangelogForDisplay.call({ session: { state: { messages: [] } }, settingsManager });
}

function render(command: () => void): string {
	const chatContainer = new Container();
	command.call({
		chatContainer,
		createChangelogMarkdown: (markdown: string) => new Text(markdown),
		ui: { requestRender() {} },
	});
	return stripAnsi(chatContainer.render(120).join("\n"));
}

// pi and the product have independent version histories.
test("repeated starts and /changelog ignore upstream releases without product notes", () => {
	expect(startup()).toBeUndefined();
	expect(settingsManager.getLastChangelogVersion()).toBe(VERSION);
	expect(startup()).toBeUndefined();
	expect(render(prototype.handleChangelogCommand)).toContain("No changelog entries found.");
});

test("only product notes appear on upgrade and in /changelog, without pi link rewriting", () => {
	const notes = `## [${VERSION}]\n[Product feature](feature.md)`;
	writeFileSync(join(root, "docs", `${BRAND.name}-changelog.md`), notes);
	settingsManager.setLastChangelogVersion("0.0.0");
	expect(startup()).toBe(notes);
	expect(startup()).toBeUndefined();
	const history = render(prototype.handleChangelogCommand);
	expect(history).toContain("[Product feature](feature.md)");
	expect(history).not.toContain("Upstream feature");
});

test("product update notice does not advertise pi release history", () => {
	const notice = render(function (this: InteractiveMode) {
		InteractiveMode.prototype.showNewVersionNotification.call(this, { version: "2.0.0", note: "New feature" });
	});
	expect(notice).toContain("New feature");
	expect(notice).not.toContain("pi.dev/changelog");
});
