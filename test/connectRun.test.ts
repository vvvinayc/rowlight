import { test } from 'node:test';
import assert from 'node:assert/strict';
import { liveQuestion, runButton, writesIn } from '../src/shared/connectRun';

test('writesIn finds only what can change data', () => {
  assert.deepEqual(writesIn("select * from t where note = 'delete me'; show tables; use bi", 'mysql'), []);
  assert.deepEqual(writesIn("select 1;\nupdate t set a = 1 where id = 2;\ndelete from t where id = 3", 'mysql'), ['update t set a = 1 where id = 2', 'delete from t where id = 3']);
  assert.equal(writesIn('with a as (select 1) update t join a set t.x = 1', 'mysql').length, 1);
  assert.equal(writesIn('call close_day()', 'mysql').length, 1);
  assert.equal(writesIn('-- update later\nselect replace(a, 1, 2) from t', 'mysql').length, 0);
  assert.equal(writesIn('select 1 update t set a = 1', 'mssql').length, 1);
  assert.equal(writesIn('exec dbo.close_day', 'mssql').length, 1);
  assert.equal(writesIn('select top 5 * from t', 'mssql').length, 0);
});

test('liveQuestion only for writes on PROD / DR with writes allowed', () => {
  const up = 'update t set a = 1 where id = 2';
  assert.equal(liveQuestion('Client UAT', false, up, 'mysql'), null);
  assert.equal(liveQuestion('Client DR', true, up, 'mysql'), null);
  assert.equal(liveQuestion('Client DR', false, 'select 1', 'mysql'), null);
  const q = liveQuestion('Client DR', false, up, 'mysql')!;
  assert.equal(q.title, 'Run this on Client DR?');
  assert.ok(q.text.includes(up));
  assert.ok(!q.text.includes('more statement'));
  assert.ok(liveQuestion('Client Production', false, `${up}; ${up}; ${up}`, 'mysql', 'No WHERE')!.text.match(/2 more statements[\s\S]*⚠ No WHERE/));
  assert.ok(liveQuestion('Client DR', false, `update t set a = '${'x'.repeat(5000)}'`, 'mysql')!.text.length < 700);
});

test('runButton', () => {
  const b = (connected: boolean, connecting: boolean, running: boolean, auto: boolean) => { const r = runButton({ connected, connecting, running, auto }); return r.label + (r.disabled ? ' (off)' : ''); };
  assert.equal(b(true, false, false, true), 'Run');
  assert.equal(b(true, false, true, true), 'Run (off)');
  assert.equal(b(false, false, false, true), 'Connect & Run');
  assert.equal(b(false, true, false, true), 'Connecting… (off)');
  assert.equal(b(false, false, false, false), 'Run (off)');
});
