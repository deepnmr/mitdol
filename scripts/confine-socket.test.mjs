import assert from 'node:assert/strict';
import {test} from 'node:test';
import * as confinement from './confine.mjs';

test('264-1: a socket absent from the mount list still requires a kernel filter', () => {
  const argv = confinement.bubblewrapArguments([], [], '');
  const i = argv.indexOf('--seccomp');
  assert.ok(i > 0, 'missing kernel socket protection on an empty socket table');
  assert.equal(argv[i + 1], '0');
  assert.ok(argv.includes('--unshare-all'));
});

// Decode the actual sock_filter bytes passed to bwrap, including jump offsets.
function verdict(bytes, arch, syscall, domain) {
  let accumulator;
  for (let pc = 0; pc < bytes.length; pc += 8) {
    const k = bytes.readUInt32LE(pc + 4);
    const op = bytes.readUInt16LE(pc);
    if (op === 6) return k;
    if (op === 32) {
      accumulator = {0: syscall, 4: arch, 16: domain}[k];
      assert.notEqual(accumulator, undefined);
    } else {
      assert.ok(op === 21 || op === 53);
      const yes = op === 21 ? accumulator === k : accumulator >= k;
      pc += 8 * bytes[pc + (yes ? 2 : 3)];
    }
  }
  assert.fail('filter fell through');
}

test('264-1: both supported ABIs deny local sockets, connect and async rings but keep pipes', () => {
  for (const [cpu, arch, socket, connect, pair] of [['x64',0xc000003e,41,42,53],['arm64',0xc00000b7,198,203,199]]) {
    const bytes = confinement.socketFilter(cpu);
    for (const [nr,domain] of [[socket,1],[connect,8],[425,2],[socket+0x40000000,1]])
      assert.equal(verdict(bytes,arch,nr,domain),0x50001);
    assert.equal(verdict(bytes,0x40000003,102,1),0x50001);
    assert.equal(verdict(bytes,arch,pair,1),0x7fff0000);
    assert.equal(verdict(bytes,arch,socket,2),0x7fff0000);
  }
  assert.equal(confinement.socketFilter('unknown'),undefined);
});
