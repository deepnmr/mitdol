import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { EventEmitter } from 'node:events';
import { syncBuiltinESMExports } from 'node:module';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { runInNewSession } from './confine.mjs';

test('266-1 an exited leader cannot leave the caller waiting on inherited pipes', async t => {
  const leader = Object.assign(new EventEmitter(), {
    stdout: new PassThrough(), stderr: new PassThrough(), exitCode: 7,
  });
  const mock = t.mock.method(childProcess, 'spawn', () => leader);
  syncBuiltinESMExports();
  t.after(() => { mock.mock.restore(); syncBuiltinESMExports(); });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const done = runInNewSession('unused', []);
  leader.emit('exit', 7, null);
  await Promise.resolve();
  t.mock.timers.tick(2000);
  assert.equal(leader.stdout.destroyed, true);
  assert.equal(leader.stderr.destroyed, true);
  await assert.rejects(done, /output.*open/i);
});
