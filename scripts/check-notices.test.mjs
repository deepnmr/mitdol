import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync, writeFileSync, mkdtempSync, rmSync, mkdirSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkNotices } from './check-notices.mjs';

const source = new URL('../', import.meta.url);
const notice = readFileSync(new URL('NOTICE', source), 'utf8');
function verify(t, damaged) {
  assert.notEqual(damaged, notice);
  const root = mkdtempSync(join(tmpdir(), 'notice-test-'));
  t.after(() => rmSync(root, {recursive:true, force:true}));
  const milo = 'node_modules/undici/lib/milo';
  mkdirSync(join(root, milo), {recursive:true});
  for (const path of ['LICENSE', 'NOTICE', milo + '/LICENSE.md']) copyFileSync(new URL(path, source), join(root, path));
  checkNotices(root);
  writeFileSync(join(root, 'NOTICE'), damaged);
  assert.throws(() => checkNotices(root), /notice/i);
}

test('a single missing QuickJS copyright fails', t => {
  verify(t, notice.replace(/^.*Charlie Gordon.*$/m, ''));
});

test('swapping license and body together fails', t => {
  const first = notice.indexOf('License:', notice.indexOf('llhttp@'));
  const last = notice.indexOf('License:', notice.indexOf('highlight.js@11.9.0'));
  const left = notice.slice(first, notice.indexOf('QuickJS-NG@', first));
  const right = notice.slice(last, notice.indexOf('has-flag (version undetermined)', last));
  assert.ok(left.includes('Fedor Indutny') && right.includes('Ivan Sagalaev'));
  verify(t, notice.replace(left, 'TEMP-BLOCK').replace(right, () => left).replace('TEMP-BLOCK', () => right));
});

test('truncating the last lines of llhttp fails', t => {
  const start = notice.indexOf('MERCHANTABILITY', notice.indexOf('llhttp@'));
  assert.ok(start > 0);
  verify(t, notice.slice(0,start) + notice.slice(notice.indexOf('QuickJS-NG@', start)));
});

test('the inventory must point at the actual heading line', t => {
  verify(t, '\n' + notice);
});
