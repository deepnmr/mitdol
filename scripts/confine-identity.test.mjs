import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { test } from 'node:test';
import * as confinement from './confine.mjs';
import { callerOf } from './confine-test-support.mjs';

const owned = {parent:11, group:11, start:'same', state:'S'};

for (const group of [88,11]) {
  test(group === 88 ? 'a shared orphan parent cannot identify a replacement' : 'a same-group orphan is still cleaned up', () => {
    const snapshots = [[33,11,'S'], [1,11,'S'], [1,group,'S'], [1,group,'T']];
    const sent = [];
    const tracker = confinement.trackChildren(11, () => {
      if (!snapshots.length) return new Map();
      const [parent,groupId,state] = snapshots.shift();
      return new Map([[42,{parent,group:groupId,state,start:'same'}]]);
    }, (...args) => sent.push(args));
    tracker.sample();
    tracker.sample();
    tracker.finish();
    assert.deepEqual(sent, group === 88 ? [] : [[42,'SIGSTOP'],[42,'SIGKILL']]);
  });
}

test('a failed resume does not strand the next stopped child after ps fails', () => {
  const sent = [];
  const tracker = confinement.trackChildren(11, () => {
    if (sent.length) throw new Error('ps failed');
    return new Map([[42,owned],[43,owned]]);
  }, (pid, action) => {
    sent.push([pid,action]);
    if (pid === 42 && action === 'SIGCONT') throw Object.assign(new Error('blocked'), {code:'EPERM'});
  });
  assert.throws(() => tracker.finish(), (error) => {
    assert.deepEqual(sent.slice(-2), [[42,'SIGCONT'],[43,'SIGCONT']]);
    return error instanceof AggregateError && /blocked/.test(error.message) && /ps failed/.test(error.message);
  });
});

test('finish retries the first ps and signals only the owned group on exhaustion', () => {
  let calls = 0;
  const sent = [];
  const tracker = confinement.trackChildren(11, () => {
    if (++calls === 1) return new Map([[42,owned]]);
    throw new Error('ps failed');
  }, (...args) => sent.push(args));
  tracker.sample();
  assert.throws(() => tracker.finish(), /ps failed/);
  assert.deepEqual(sent, [[-11,'SIGKILL']]);
  assert.equal(calls, 4);
});

test('a transient first ps failure recovers without group termination', () => {
  let calls = 0;
  const tracker = confinement.trackChildren(11, () => {
    if (++calls === 1) throw new Error('transient');
    return new Map();
  }, () => assert.fail('unexpected signal'));
  tracker.finish();
  assert.equal(calls, 2);
});

for (const parent of [1,90]) {
  test('a different group and parent after STOP do not prove identity: ' + parent, () => {
    const sent = [];
    const tracker = confinement.trackChildren(11, () => new Map([[42, sent.length ?
      {...owned,parent,group:88,state:'T'} : owned]]), (...args) => sent.push(args));
    tracker.finish();
    assert.deepEqual(sent, [[42,'SIGSTOP'],[42,'SIGCONT']]);
  });
}

test('a missing row with incomplete parsing must not strand a stopped process', () => {
  const sent = [];
  const tracker = confinement.trackChildren(11, () => {
    const rows = new Map();
    if (!sent.length) rows.set(42,owned);
    else rows.incomplete = true;
    return rows;
  }, (...args) => sent.push(args));
  tracker.finish();
  assert.deepEqual(sent, [[42,'SIGSTOP'],[42,'SIGCONT']]);
});

test('a reassigned PID is resumed instead of killed after STOP', () => {
  const signals = [];
  let changed = false;
  const snapshot = () => new Map([[42, {parent:changed ? 1 : 11, state:changed ? 'T' : 'S', start:changed ? 'new' : 'old'}]]);
  const tracker = confinement.trackChildren(11, snapshot, (pid, signal) => {
    signals.push([pid, signal]);
    if (signal === 'SIGSTOP') changed = true;
  });
  tracker.sample();
  tracker.finish();
  assert.deepEqual(signals, [[42,'SIGSTOP'],[42,'SIGCONT']]);
});

for (const cancel of [false,true]) {
  test(`a sampled orphan is removed on ${cancel ? 'abort' : 'normal exit'}`, async () => {
    const leaf = 'console.log(process.pid);setTimeout(()=>{},12000)';
    const middle = `require('node:child_process').spawn(process.execPath,['-e',${JSON.stringify(leaf)}],{detached:true,stdio:'inherit'}).unref();setTimeout(()=>process.exit(0),1500)`;
    const root = `require('node:child_process').spawn(process.execPath,['-e',${JSON.stringify(middle)}],{stdio:'inherit'}).once('exit',()=>{console.log('orphan');if(${cancel})setTimeout(()=>{},12000)})`;
    const caller = spawn(process.execPath, callerOf(process.execPath,['-e',root]));
    const signal = AbortSignal.timeout(6500);
    const done = once(caller,'close',{signal});
    done.catch(()=>{});
    let pid;
    try {
      let text = '';
      while (!text.includes('orphan')) text += (await once(caller.stdout,'data',{signal}))[0];
      pid = Number(text.split('\n')[0]);
      assert.ok(Number.isSafeInteger(pid) && pid > 1);
      if (cancel) caller.kill('SIGTERM');
      assert.deepEqual(await done, [cancel ? 130 : 0,null]);
      while (!signal.aborted) {
        try { process.kill(pid,0); } catch (err) { if (err.code === 'ESRCH') break; throw err; }
        await new Promise(resolve=>setTimeout(resolve,10));
      }
      assert.throws(()=>process.kill(pid,0),{code:'ESRCH'});
      pid = undefined;
    } finally {
      caller.kill('SIGKILL');
      if (pid > 1) try { process.kill(pid,'SIGKILL'); } catch (err) { if (err.code !== 'ESRCH') throw err; }
    }
  });
}
