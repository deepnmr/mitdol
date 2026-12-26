import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

test("recorder escapes newlines instead of allowing forged readiness records", () => {
	const root = mkdtempSync(join(tmpdir(), "recorder-lines-"));
	try {
		const log = join(root, "hosts");
		const code = `import dns from 'node:dns'; dns.lookup('bad\\nCHECKLIST_NET_RECORDER_READY:999',()=>{});`;
		spawnSync(process.execPath, ["--import", new URL("./net-recorder.mjs", import.meta.url).href, "--input-type=module", "-e", code], { env: { ...process.env, CHECKLIST_NET_LOG: log }, encoding: "utf8" });
		assert.equal(readFileSync(log, "utf8").split("\n").filter(line => /^CHECKLIST_NET_RECORDER_READY:/.test(line)).length, 1);
	} finally { rmSync(root, { recursive: true, force: true }); }
});

test("recorder binds readiness to its pid and records HTTP connections with null paths", () => {
	const root = mkdtempSync(join(tmpdir(), "recorder-test-"));
	try {
		const log = join(root, "hosts");
		const result = spawnSync(process.execPath, ["--import", new URL("./net-recorder.mjs", import.meta.url).href, "--input-type=module", "-e", `import http from 'node:http'; console.log(process.pid); const server=http.createServer((req,res)=>res.end('ok')); server.listen(0,'127.0.0.1',()=>http.get({host:'127.0.0.1',port:server.address().port},res=>{res.resume();res.on('end',()=>server.close())}));`], { env: { ...process.env, CHECKLIST_NET_LOG: log }, encoding: "utf8" });
		assert.equal(result.status, 0, result.stderr);
		const text = readFileSync(log, "utf8");
		assert.match(text, /127\.0\.0\.1:\d+/);
		assert.ok(text.includes(`CHECKLIST_NET_RECORDER_READY:${result.stdout.trim()}\n`));
	} finally { rmSync(root, { recursive: true, force: true }); }
});

test("recorder includes numeric string ports accepted by Node", () => {
	const root = mkdtempSync(join(tmpdir(), "recorder-ports-"));
	try {
		const log = join(root, "hosts");
		const code = `import net from 'node:net'; const server=net.createServer(s=>s.end()); server.listen(0,'127.0.0.1',()=>{let left=3; for(const port of ['0x'+server.address().port.toString(16),' '+server.address().port,server.address().port+'.0']) {const s=net.connect(port,'127.0.0.1');s.on('error',()=>{});s.on('close',()=>{if(--left===0)server.close()});}});`;
		const result = spawnSync(process.execPath, ["--import", new URL("./net-recorder.mjs", import.meta.url).href, "--input-type=module", "-e", code], { env: { ...process.env, CHECKLIST_NET_LOG: log }, encoding: "utf8", timeout: 10000 });
		assert.equal(result.status, 0, result.stderr);
		const text = readFileSync(log, "utf8");
		assert.match(text, /127\.0\.0\.1:0x[0-9a-f]+/);
		assert.match(text, /127\.0\.0\.1: \d+/);
		assert.match(text, /127\.0\.0\.1:\d+\.0/);
	} finally { rmSync(root, { recursive: true, force: true }); }
});
