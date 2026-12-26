// Hidden shell command names end to end: the layer host's permission gate in front of the real bash tool.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/compat";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ExtensionUIContext } from "../../src/core/extensions/types.ts";
import { hostSession } from "./support/host-session.ts";

const closers: (() => Promise<void>)[] = [];
afterEach(async () => {
	while (closers.length) await closers.pop()?.();
});

interface Outcome {
	isError: boolean;
	text: string;
	markerKept: boolean;
}

/** One session; `run` lets the faux model call bash once per command and reports each tool result. */
async function session(permissions: unknown, confirm?: () => Promise<boolean>) {
	const host = await hostSession(
		[],
		{ permissions },
		confirm ? { uiContext: { confirm } as unknown as ExtensionUIContext, mode: "tui" } : {},
	);
	closers.push(() => host.close());
	mkdirSync(join(host.dir, "src"));
	writeFileSync(join(host.dir, "src", "a.ts"), "");
	writeFileSync(join(host.dir, "foo"), "rm here\n");
	return async (command: string): Promise<Outcome> => {
		const marker = join(host.dir, "marker");
		writeFileSync(marker, "keep");
		let outcome: { isError: boolean; text: string } | undefined;
		host.faux.setResponses([
			fauxAssistantMessage(fauxToolCall("bash", { command }), { stopReason: "toolUse" }),
			({ messages }) => {
				for (let index = messages.length - 1; index >= 0; index--) {
					const message = messages[index];
					if (message?.role !== "toolResult") continue;
					const lines: string[] = [];
					for (const block of message.content) lines.push(block.type === "text" ? block.text : "");
					outcome = { isError: message.isError, text: lines.join("\n") };
					break;
				}
				return fauxAssistantMessage("done");
			},
		]);
		await host.session.prompt(`run ${command}`);
		if (!outcome) throw new Error(`no tool result for ${command}`);
		return { ...outcome, markerKept: existsSync(marker) };
	};
}

const denyRm = { rules: [{ tool: "bash", match: "rm*", action: "deny" }] };

describe("a named rm restriction in a real session", () => {
	it("refuses every hidden or indirect rm and keeps the marker file", async () => {
		const run = await session(denyRm);
		for (const command of [
			"c=rm; $c marker",
			"r$@m -rf marker",
			"$'rm' -rf marker",
			"{rm,-rf,marker}",
			"/bin/r[m] -rf marker",
			`rm\${IFS}-rf\${IFS}marker`,
			"3>f rm marker",
			'sh -c "rm marker"',
			"eval 'rm marker'",
			'env X=1 bash -lc "rm marker"',
		]) {
			const outcome = await run(command);
			expect.soft(outcome.isError, command).toBe(true);
			expect.soft(outcome.text, command).toContain("Permission denied");
			expect.soft(outcome.markerKept, command).toBe(true);
		}
		const hidden = await run("c=rm; $c marker");
		expect(hidden.text).toContain("could not be determined");
	});

	it("runs normal commands with expansions in argument positions without a question", async () => {
		const confirm = vi.fn(async () => false);
		const run = await session(denyRm, confirm);
		for (const command of [
			"echo $HOME",
			"FOO=1 true",
			"ls src/*.ts",
			"xargs grep rm foo",
			"find . -name rm -print",
			'echo "rm -rf x"',
		]) {
			const outcome = await run(command);
			expect.soft(outcome.isError, `${command}: ${outcome.text}`).toBe(false);
			expect.soft(outcome.markerKept, command).toBe(true);
		}
		expect(confirm).not.toHaveBeenCalled();
	});

	it("asks for a hidden name at every call when a screen exists", async () => {
		const confirm = vi.fn(async () => true);
		const run = await session(denyRm, confirm);
		for (let call = 0; call < 2; call++) {
			const outcome = await run("c=echo; $c hidden-ok");
			expect(outcome.isError).toBe(false);
			expect(outcome.text).toContain("hidden-ok");
		}
		expect(confirm).toHaveBeenCalledTimes(2);
	});

	it("does not ask when only a tool * path rule exists", async () => {
		const confirm = vi.fn(async () => false);
		const run = await session({ rules: [{ tool: "*", match: "/secret/*", action: "deny" }] }, confirm);
		const outcome = await run("c=echo; $c hidden-ok");
		expect(outcome.isError).toBe(false);
		expect(outcome.text).toContain("hidden-ok");
		expect(confirm).not.toHaveBeenCalled();
	});
});
