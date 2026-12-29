import test from 'node:test';
import assert from 'node:assert/strict';
import { findEntries, ONE_FLAG, oneName, ourEntry, pickShare, relinked, shareNames } from '../src/shared/claudeShares';

const s = (name: string) => ({ url: 'http://127.0.0.1:1/' + name, token: 't', name });
const err = (r: ReturnType<typeof pickShare>) => ('error' in r ? r.error : 'no error');
const name = (r: ReturnType<typeof pickShare>) => ('share' in r ? r.share.name : 'error');

test('which connection: never a guess', () => {
  const two = { a: s('ZZ Production'), b: s('ZZ Audit') };
  assert.match(err(pickShare({}, 'ZZ Audit')), /not sharing any/);
  assert.equal(name(pickShare({ a: s('ZZ Audit') }, undefined)), 'ZZ Audit');
  assert.match(err(pickShare(two, undefined)), /ZZ Production[\s\S]*ZZ Audit/);
  assert.match(err(pickShare(two, '  ')), /Say which one/);
  assert.equal(name(pickShare(two, ' zz audit ')), 'ZZ Audit');
  assert.match(err(pickShare(two, 'ZZ')), /is not shared/);
  assert.match(err(pickShare({ a: s('ZZ Production') }, 'ZZ Preprod')), /is not shared/); // one share, other name: still no
});

test('two connections with the same name need the id', () => {
  const same = { a1: s('ZZ Audit'), b2: s('zz audit') };
  assert.deepEqual(shareNames(same), ['ZZ Audit (id a1)', 'zz audit (id b2)']);
  assert.match(err(pickShare(same, 'ZZ Audit')), /More than one/);
  assert.equal(name(pickShare(same, 'b2')), 'zz audit');
  assert.equal(name(pickShare(same, 'zz audit (id b2)')), 'zz audit');
});

test('entries of this Rowlight in a Claude config', () => {
  const file = 'C:\\Data\\Rowlight\\mcp-shares.json';
  const old = (id: string, shares = file) => ({ command: 'r.exe', args: ['bridge.js', '--connection', id, '--name', 'X', '--shares', shares] });
  const one = { command: 'r.exe', args: ['bridge.js', ONE_FLAG, '--shares', 'c:/data/rowlight/mcp-shares.json'] };
  const servers = { 'rowlight-a': old('1'), 'rowlight-b': old('2'), other: { command: 'x', args: ['y'] }, http: { type: 'http', url: 'u' }, test: old('3', 'D:\\other\\mcp-shares.json') };
  assert.deepEqual(findEntries(servers, file), { old: { 1: ['rowlight-a'], 2: ['rowlight-b'] } });
  assert.equal(findEntries({ ...servers, rowlight: one }, file).one, 'rowlight');
  assert.equal(ourEntry(one, file), 'one');
  assert.equal(oneName(servers, file), 'rowlight');
  assert.equal(oneName({ rowlight: { command: 'x', args: [] } }, file), 'rowlight-2'); // another program's entry is kept
  assert.equal(oneName({ rowlight: one }, file), 'rowlight');
  assert.deepEqual(findEntries(undefined, file), { old: {} });
});

test('entries of a moved app are repaired in place', () => {
  const now = { command: 'new.exe', script: 'new/bridge.js', sharesFile: 'D:\\d\\mcp-shares.json' };
  const e = (command: string, script: string, shares = now.sharesFile, id = '1') => ({ command, args: [script, '--connection', id, '--name', 'X', '--shares', shares], env: { A: 'b' } });
  assert.equal(relinked(e('new.exe', 'new/bridge.js'), now, new Set(['1'])), undefined);
  assert.deepEqual(relinked(e('old.exe', 'old/bridge.js', 'C:\\old\\mcp-shares.json'), now, new Set(['1'])), { ...e('new.exe', 'new/bridge.js'), env: { A: 'b', ELECTRON_RUN_AS_NODE: '1' } });
  assert.equal(relinked(e('old.exe', 'old/bridge.js', 'C:\\old\\mcp-shares.json', '9'), now, new Set(['1'])), undefined); // not one of our connections
  assert.equal(relinked({ command: 'x', args: ['y'] }, now, new Set(['1'])), undefined);
  assert.equal(relinked({ url: 'u' } as never, now, new Set(['1'])), undefined);
  assert.deepEqual(relinked({ command: 'old.exe', args: ['old/bridge.js', ONE_FLAG, '--shares', now.sharesFile] }, now, new Set())!.args, ['new/bridge.js', ONE_FLAG, '--shares', now.sharesFile]);
});
