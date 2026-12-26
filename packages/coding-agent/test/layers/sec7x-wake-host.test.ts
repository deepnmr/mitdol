// Mount through the real extension, driving its registered hooks in engine order.
import { createHash } from "node:crypto";
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	realpathSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { ENV_AGENT_DIR } from "../../src/config.ts";
import type { ExtensionAPI, ExtensionContext, ExtensionMode } from "../../src/core/extensions/types.ts";
import { createLayersExtension } from "../../src/layers/host.ts";
import { Ledger } from "../../src/layers/ledger.ts";
import { dispatchLayerRpc, subscribeLayerOutput } from "../../src/layers/output.ts";
import { runWake } from "../../src/layers/wake.ts";

const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
	while (cleanup.length) await cleanup.pop()?.();
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
});
function workspace(code = 'api.wake.registerSource("mail", s=>s.text)') {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), "host-")));
	const folder = join(dir, "demo");
	mkdirSync(folder);
	writeFileSync(
		join(folder, "layer.json"),
		JSON.stringify({ name: "probe", version: "1.0.0", level: 1, engine: "*", main: "index.mjs" }),
	);
	writeFileSync(
		join(folder, "index.mjs"),
		`export default function setup(api){api.emit("mounted",true);api.registerRpc("ping",()=>true);${code}}`,
	);
	const records: Record<string, unknown>[] = [];
	const off = subscribeLayerOutput((r) => records.push(r));
	cleanup.push(() => {
		off();
		rmSync(dir, { recursive: true, force: true });
	});
	vi.stubEnv(ENV_AGENT_DIR, dir);
	vi.spyOn(console, "log").mockImplementation(() => {});
	vi.spyOn(console, "error").mockImplementation(() => {});
	writeFileSync(join(dir, "engine.json"), JSON.stringify({ layers: { paths: [folder], trusted: [folder] } }));
	return { dir, folder, records };
}
async function mount(dir: string, id = "same", mode: ExtensionMode = "print") {
	const hooks = new Map<string, ((event: object, ctx: ExtensionContext) => Promise<void>)[]>();
	const notify = vi.fn();
	const sendMessage = vi.fn();
	const ctx = {
		modelRegistry: {
			find: () => ({ provider: "mock", id: "demo" }),
			getProvider: () => ({ provider: "mock" }),
			getAll: () => [{ provider: "mock" }],
			getApiKeyForProvider: () => new Promise(() => {}),
		},
		sessionManager: { getSessionFile: () => join(dir, `${id}.jsonl`), getSessionId: () => id },
		mode,
		ui: { notify },
		cwd: dir,
		hasUI: mode === "tui",
	} as unknown as ExtensionContext;
	await createLayersExtension({ agentDir: dir })({
		registerFlag: vi.fn(),
		sendMessage,
		on: (name: string, cb: (event: object, ctx: ExtensionContext) => Promise<void>) =>
			hooks.set(name, [...(hooks.get(name) ?? []), cb]),
	} as unknown as ExtensionAPI);
	async function emit(name: string) {
		for (const cb of hooks.get(name) ?? []) await cb({ type: name }, ctx);
	}
	let ended = false;
	async function stop() {
		if (!ended) {
			ended = true;
			await emit("session_shutdown");
		}
	}
	cleanup.push(stop);
	return { start: () => emit("session_start"), stop, sendMessage, notify };
}
it("100-1 does not grant trust from a relative launcher path listed in settings", async () => {
	const f = workspace();
	writeFileSync(join(f.dir, "engine.json"), JSON.stringify({ layers: { paths: [f.folder] } }));
	vi.stubEnv("PI_PRODUCT_LAYERS", relative(process.cwd(), f.folder));
	await mount(f.dir);
	expect(f.records.some((r) => r.type === "layer_event")).toBe(false);
	expect(f.records.some((r) => String(r.message).includes("PRODUCT_LAYERS"))).toBe(true);
	vi.stubEnv("PI_PRODUCT_LAYERS", f.folder);
	await mount(f.dir);
	expect(f.records.some((r) => r.type === "layer_event")).toBe(true);
});
it("108-1 ignores trust from another uid and repairs own writable folders", async () => {
	const f = workspace();
	const uid = process.getuid!();
	const spy = vi.spyOn(process, "getuid").mockReturnValue(uid + 1);
	await mount(f.dir);
	expect(f.records.some((r) => r.type === "layer_event")).toBe(false);
	expect(f.records.some((r) => String(r.message).includes(f.dir))).toBe(true);
	spy.mockRestore();
	chmodSync(f.dir, 0o777);
	await mount(f.dir);
	expect(statSync(f.dir).mode & 0o022).toBe(0);
	expect(f.records.some((r) => r.type === "layer_event")).toBe(true);
});
it("120-1 cancels jobs and unregisters RPC after a failed child disposer", async () => {
	const f = workspace(
		'api.on("session_start",()=>{api.jobs.start({title:"job",run:signal=>new Promise(resolve=>signal.addEventListener("abort",()=>{api.emit("cancelled",true);resolve("")}))});api.children.spawn({title:"child",prompt:"hi",model:{provider:"mock",id:"demo"}})})',
	);
	const h = await mount(f.dir);
	const update = Ledger.prototype.update;
	vi.spyOn(Ledger.prototype, "update").mockImplementation(function (this: Ledger, id, patch) {
		if (this.get(id)?.kind === "child" && patch.state === "cancelled") throw Error("ledger failure");
		return update.call(this, id, patch);
	});
	await h.start();
	await h.stop();
	expect(f.records.some((r) => r.name === "cancelled")).toBe(true);
	expect(f.records.some((r) => String(r.message).includes("ledger failure"))).toBe(true);
	expect(await dispatchLayerRpc({ layer: "probe", method: "ping", params: {} })).toMatchObject({ kind: "error" });
});
const send = (session: string, id: string) => runWake([session, "--source", "mail", "--id", id, "--text", id]);
it.each(["tui", "print", "rpc", "json"] as const)(
	"195-1 %s second host gives one notice and never marks deliveries",
	async (mode) => {
		const f = workspace();
		const a = await mount(f.dir);
		const b = await mount(f.dir, "same", mode);
		await a.start();
		const file = join(f.dir, "ledger", readdirSync(join(f.dir, "ledger"))[0]);
		const hash = () => createHash("sha256").update(readFileSync(file)).digest("hex");
		const before = hash();
		await b.start();
		const notice = mode === "tui" ? b.notify : vi.mocked(console.error);
		expect(notice).toHaveBeenCalledTimes(1);
		expect(notice.mock.calls[0][0]).toContain("same");
		expect(notice.mock.calls[0][0]).toContain(String(process.pid));
		expect(notice.mock.calls[0][0]).toMatch(/wake/i);
		expect(hash()).toBe(before);
		expect(await send("same", "one")).toBe(0);
		const after = hash();
		await b.stop();
		expect(hash()).toBe(after);
		expect(await send("same", "two")).toBe(0);
		expect(a.sendMessage).toHaveBeenCalledTimes(2);
		expect(b.sendMessage).not.toHaveBeenCalled();
		await a.stop();
		expect(readdirSync(join(f.dir, "ledger-locks")).filter((n) => n.endsWith(".lock"))).toEqual([]);
		expect(existsSync(join(f.dir, "wake", "same", "owner.json"))).toBe(false);
	},
);
it("195-1 different ids have independent owners", async () => {
	const f = workspace();
	const a = await mount(f.dir, "one");
	const b = await mount(f.dir, "two");
	await Promise.all([a.start(), b.start()]);
	expect(await send("one", "a")).toBe(0);
	expect(await send("two", "b")).toBe(0);
	expect(a.sendMessage).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ content: "a" }), expect.anything());
	expect(b.sendMessage).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ content: "b" }), expect.anything());
});
it("192-1 waits for asynchronous session_start source registration", async () => {
	const f = workspace(
		'api.on("session_start",async()=>{await new Promise(resolve=>setImmediate(resolve));api.wake.registerSource("mail",s=>s.text)})',
	);
	const a = await mount(f.dir);
	const start = a.start();
	expect(await send("same", "first")).toBe(0);
	expect(console.log).toHaveBeenLastCalledWith("queued");
	await start;
	expect(await send("same", "last")).toBe(0);
	expect(a.sendMessage.mock.calls.map(([m]) => m.content)).toEqual(["first", "last"]);
});
