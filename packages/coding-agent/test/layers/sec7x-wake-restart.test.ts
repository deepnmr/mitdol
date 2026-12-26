// Kill real writers at synchronous filesystem boundaries using a pipe barrier.
import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { once } from "node:events";
import { linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { afterEach, expect, it, vi } from "vitest";
import { ENV_AGENT_DIR } from "../../src/config.ts";
import { runWake } from "../../src/layers/wake.ts";

const program = String.raw`import fs from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import {Ledger} from './src/layers/ledger.ts';
import {createWakeFeature} from './src/layers/wake.ts';
import {createJobsFeature} from './src/layers/jobs.ts';
const [dir,stop]=process.argv.slice(1);
const say=value=>fs.writeSync(1,JSON.stringify(value)+'\n');
const passed=new Set();function checkpoint(point){if(passed.has(point))return;passed.add(point);if(point===stop||stop==='dead'&&point==='hold'){say({point});fs.readSync(0,Buffer.alloc(1),0,1,null)}}
for(const method of ['mkdirSync','renameSync','writeFileSync','unlinkSync','appendFileSync']){
const real=fs[method];fs[method]=(...args)=>{
const path=String(args[0]);const dest=String(args[1]);
if(method==='unlinkSync'&&path.includes('.lock.claim/'))checkpoint('dead');
const result=real(...args);
if(method==='mkdirSync'&&path.includes('.candidate-'))checkpoint('candidate');
if(method==='writeFileSync'&&path.includes('.candidate-'))checkpoint('identity');
if(method==='unlinkSync'&&path.includes('.lock.claim/'))checkpoint('vacant');
if(method==='renameSync'&&dest.endsWith('.lock.claim'))checkpoint('elected');
if(method==='writeFileSync'&&path.includes('/.owner-'))checkpoint('owner-temp');
if(method==='mkdirSync'&&path.endsWith('/wake/same'))checkpoint('inbox');
if(method==='writeFileSync'&&path.includes('/.bound-'))checkpoint('binding-temp');
if(method==='unlinkSync'&&path.includes('.consumer/'))checkpoint('consumer-vacant');
if(method==='renameSync'&&dest.endsWith('.consumer'))checkpoint('consumer');
if(method==='writeFileSync'&&path.includes('/.post-'))checkpoint('hint-temp');
if(method==='unlinkSync'&&path.endsWith('.lock'))checkpoint('unpublish');
if(method==='renameSync'&&dest.endsWith('.lock'))checkpoint('published');
if(method==='renameSync'&&dest.endsWith('/bound'))checkpoint('bound');
if(method==='appendFileSync'&&dest.includes('signal:mail:one'))checkpoint(dest.includes('"op":"put"')?'prepared':dest.includes(':delivering')?'delivering':'final');
if(method==='renameSync'&&dest.endsWith('.answer'))checkpoint('answered');
if(method==='unlinkSync'&&path.endsWith('.signal'))checkpoint('removed');
if(method==='unlinkSync'&&path.endsWith('owner.json'))checkpoint('shutdown');
return result
}}
syncBuiltinESMExports();
let ledger;
try{ledger=Ledger.forSession(dir+'/ledger','same',dir+'/session.jsonl','host')}catch(e){say({loser:e.message});process.exit(0)}
const host={agentDir:dir,ledger:()=>ledger,isMounted:()=>true,layerContext:()=>({session:{id:()=> 'same'}}),report:(...values)=>say({error:values.map(String)}),call:async(l,w,cb)=>cb(),pi:{sendMessage:m=>{say({sent:m.details,content:m.content});if(m.customType==='layer_wake')checkpoint('sent')}}};
const feature=createWakeFeature(host);if(feature.prepare)feature.prepare();checkpoint('before-ready');
feature.forLayer({name:'demo'}).registerSource('mail',s=>{checkpoint('handler');return 'stored '+s.id});
createJobsFeature(host).resume();feature.start();checkpoint('ready');
await new Promise(resolve=>setImmediate(resolve));checkpoint('hold');await feature.dispose();ledger.close?.();say({done:true});`;

const children = new Set<ChildProcessWithoutNullStreams>();
const folders: string[] = [];
afterEach(async () => {
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
	for (const child of children)
		if (child.exitCode === null && !child.signalCode) {
			const exit = once(child, "exit");
			child.kill("SIGKILL");
			await exit;
		}
	children.clear();
	for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true });
});
function workspace() {
	const dir = mkdtempSync(join(tmpdir(), "restart-"));
	folders.push(dir);
	return dir;
}
interface Line {
	point?: string;
	loser?: string;
	sent?: { id: string; redelivered: boolean };
	content?: string;
	done?: boolean;
}
function start(dir: string, stop = "none") {
	const child = spawn(
		process.execPath,
		["--import", "./src/experimental/source-resolver.ts", "--input-type=module", "-e", program, dir, stop],
		{ timeout: 12000 },
	);
	children.add(child);
	const lines: Line[] = [];
	let errors = "";
	child.stderr.on("data", (data) => {
		errors += data;
	});
	const reader = createInterface({ input: child.stdout });
	const ended = once(child, "close");
	const ready = new Promise<void>((resolve, reject) => {
		reader.on("line", (line) => {
			const value = JSON.parse(line);
			lines.push(value);
			if (value.point === stop || value.done || value.loser) resolve();
		});
		void ended.then(() => reject(Error(errors || "unexpected exit")));
	});
	return {
		child,
		lines,
		async barrier() {
			await ready;
			expect(lines.at(-1)?.point, JSON.stringify(lines)).toBe(stop);
		},
		release() {
			child.stdin.write("x");
		},
		async kill() {
			child.kill("SIGKILL");
			expect((await ended)[1]).toBe("SIGKILL");
		},
		async finish() {
			await ready;
			expect((await ended)[0], errors).toBe(0);
			return lines;
		},
	};
}
async function crash(dir: string, point: string) {
	const proc = start(dir, point);
	await proc.barrier();
	await proc.kill();
}
function put(dir: string, id = "one") {
	writeFileSync(join(dir, "wake", "same", `${id}.signal`), JSON.stringify({ source: "mail", id, text: id }));
}
function success(lines: Line[]) {
	expect(lines.at(-1)).toEqual({ done: true });
	expect(lines.filter((l) => l.loser)).toEqual([]);
}
it.each([
	"candidate",
	"identity",
	"dead",
	"vacant",
	"elected",
	"owner-temp",
	"published",
	"consumer-vacant",
	"consumer",
	"hint-temp",
	"unpublish",
	"before-ready",
	"ready",
	"shutdown",
])("195-1 SIGKILL at takeover step %s", async (point) => {
	const dir = workspace();
	await crash(dir, "ready");
	await crash(dir, point);
	put(dir);
	const result = await start(dir).finish();
	success(result);
	expect(result.filter((l) => l.sent)).toHaveLength(1);
	success(await start(dir).finish());
});
it.each(["inbox", "binding-temp", "bound"])(
	"192-1 sender succeeds while startup pauses at %s, then the owner dies",
	async (point) => {
		const dir = workspace();
		const proc = start(dir, point);
		await proc.barrier();
		vi.stubEnv(ENV_AGENT_DIR, dir);
		const log = vi.spyOn(console, "log").mockImplementation(() => {});
		expect(await runWake(["same", "--source", "mail", "--id", "early", "--text", "hello"])).toBe(0);
		expect(log).toHaveBeenCalledWith("queued");
		await proc.kill();
		const result = await start(dir).finish();
		success(result);
		expect(result.filter((l) => l.sent).map((l) => l.sent?.id)).toEqual(["early"]);
		success(await start(dir).finish());
	},
);
it("195-1 recovers old takeover directory and linked temp file", async () => {
	const dir = workspace();
	await crash(dir, "ready");
	const locks = join(dir, "ledger-locks");
	const path = join(locks, readdirSync(locks).find((n) => n.endsWith(".lock"))!);
	mkdirSync(`${path}.takeover`);
	linkSync(path, `${path}.old.tmp`);
	put(dir);
	const lines = await start(dir).finish();
	success(lines);
	expect(lines.filter((l) => l.sent)).toHaveLength(1);
});
it("195-1 two starters pass the same dead-owner barrier, only one takes all pending work", async () => {
	const dir = workspace();
	await crash(dir, "ready");
	for (const id of ["a", "b", "c"]) put(dir, id);
	const file = join(dir, "ledger", readdirSync(join(dir, "ledger"))[0]);
	const now = new Date().toISOString();
	writeFileSync(
		file,
		readFileSync(file, "utf8") +
			JSON.stringify({
				op: "put",
				record: {
					id: "job",
					kind: "job",
					layer: "demo",
					state: "completed",
					data: { text: "result" },
					title: "job",
					pid: 2147483647,
					createdAt: now,
					updatedAt: now,
				},
			}) +
			"\n",
	);
	const pair = [start(dir, "dead"), start(dir, "dead")];
	await Promise.all(pair.map((p) => p.barrier()));
	for (const p of pair) p.release();
	const loserIndex = await Promise.race(
		pair.map(async (p, i) => {
			await p.finish();
			return i;
		}),
	);
	const winner = pair[1 - loserIndex];
	winner.release();
	const lines = await winner.finish();
	expect(lines.filter((l) => l.sent).map((l) => l.sent?.id)).toEqual(["job", "a", "b", "c"]);
	const loser = pair[loserIndex].lines;
	expect(loser.filter((l) => l.sent)).toEqual([]);
	expect(loser.at(-1)?.loser).toContain(String(winner.child.pid));
});
it.each(["handler", "prepared", "delivering", "sent", "final", "answered", "removed"])(
	"192-1 SIGKILL at delivery step %s",
	async (point) => {
		const dir = workspace();
		await crash(dir, "ready");
		put(dir);
		await crash(dir, point);
		const result = await start(dir).finish();
		success(result);
		const sent = result.filter((l) => l.sent);
		if (["final", "answered", "removed"].includes(point)) expect(sent).toEqual([]);
		else
			expect(sent).toEqual([
				{
					sent: expect.objectContaining({ id: "one", redelivered: ["delivering", "sent"].includes(point) }),
					content: "stored one",
				},
			]);
		expect((await start(dir).finish()).filter((l) => l.sent)).toEqual([]);
	},
);
it("192-1 does not inherit readiness from a killed run", async () => {
	const dir = workspace();
	await crash(dir, "ready");
	const p = start(dir, "before-ready");
	await p.barrier();
	vi.stubEnv(ENV_AGENT_DIR, dir);
	const log = vi.spyOn(console, "log").mockImplementation(() => {});
	expect(await runWake(["same", "--id", "one", "--source", "mail", "--text", "hello"])).toBe(0);
	expect(log).toHaveBeenCalledWith("queued");
	p.release();
	const lines = await p.finish();
	expect(lines.filter((l) => l.sent).map((l) => l.sent?.id)).toEqual(["one"]);
});
