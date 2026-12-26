import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import * as policy from './confine.mjs';

function profile(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(),'settings-policy-')));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  mkdirSync(join(dir,'.config'));
  for (const path of ['.git-credentials','.docker','.kube','.config/gcloud','.azure','.pypirc']) {
    mkdirSync(join(dir,path));
  }
  return policy.commandFor('true',[],[dir],dir,dir)?.join(' ') ?? '';
}

test('264-3 configured credential stores are masked in the generated policy', t => {
  const text = profile(t);
  for (const path of ['.git-credentials','.docker','.kube','.config/gcloud','.azure','.pypirc']) assert.ok(text.includes(path),path);
});

test('264-4 desktop policy includes the pasteboard service', t => {
  if (process.platform === 'darwin') assert.match(profile(t),/com\.apple\.pasteboard/);
  else assert.ok(profile(t).includes('--unshare-all'));
});

test('264-2 writable binds take precedence over hidden temporary folders', t => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(),'bind-policy-')));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const path = join(dir,'example.sock');
  writeFileSync(path,'');
  const row = `0000: 0002 0000 0000 0001 01 123 ${path}`;
  const args = policy.bubblewrapArguments([dir],[],row);
  assert.deepEqual(args.slice(-4),['--ro-bind','/dev/null',path,'--']);
  const viaTmp = dir.replace(/^\/private\/tmp\//,'/tmp/');
  assert.ok(policy.bubblewrapArguments([viaTmp],[],row).includes(path));
});
