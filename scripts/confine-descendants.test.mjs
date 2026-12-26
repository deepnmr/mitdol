import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { test } from 'node:test';
import { callerOf } from './confine-test-support.mjs';

for (const stop of ['SIGTERM', 'SIGKILL']) {
  test(`266-1: a descendant in a separate session cannot outlive caller ${stop}`, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'session-proof-'));
    const fifo = join(dir, 'live');
    assert.equal(spawnSync('mkfifo', [fifo]).status, 0);
    const signal = AbortSignal.timeout(6000);
    const reader = spawn('cat', [fifo]);
    const eof = once(reader, 'close', {signal});
    eof.catch(()=>{});
    const detached = `const fd=require('node:fs').openSync(${JSON.stringify(fifo)},'w');console.log(process.pid);setTimeout(()=>{},12000)`;
    const child = `require('node:child_process').spawn(process.execPath,['-e',${JSON.stringify(detached)}],
      {detached:true, stdio:['ignore','inherit','inherit']});`;
    const caller = spawn(process.execPath, callerOf(process.execPath, ['-e', child]));
    caller.stderr.pipe(process.stderr);
    const closed = once(caller, 'close', {signal});
    closed.catch(()=>{});
    let pid;
    try {
      pid = Number((await once(caller.stdout, 'data', {signal}))[0].toString().trim());
      assert.ok(Number.isSafeInteger(pid) && pid > 1);
      process.kill(pid, 0);
      console.log('live detached child confirmed before', stop);
      caller.kill(stop);
      assert.deepEqual(await closed, stop === 'SIGTERM' ? [130,null] : [null,'SIGKILL']);
      // The supervisor gets EOF only after a killed caller exits. Observe the descendant itself.
      assert.deepEqual(await eof, [0,null]);
      // EOF precedes reaping. Give the OS the remainder of the same deadline, not a fresh timeout.
      while (!signal.aborted) {
        try { process.kill(pid, 0); }
        catch (error) { if (error.code === 'ESRCH') break; throw error; }
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      assert.throws(() => process.kill(pid, 0), {code:'ESRCH'});
      pid = undefined;
    } finally {
      caller.kill('SIGKILL');
      reader.kill();
      rmSync(dir, {recursive:true,force:true});
      if (Number.isSafeInteger(pid) && pid > 1) {
        try { process.kill(pid, 'SIGKILL'); } catch(error) { if (error.code !== 'ESRCH') throw error; }
      }
    }
  });
}
