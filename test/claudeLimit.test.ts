import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clock, cleanClaudeLimit, limited, limitText } from '../src/shared/claudeLimit';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

test('texts and allowed values', () => {
  assert.deepEqual([15, 60, 75, 300].map(limitText), ['15 s', '1 min', '1 min 15 s', '5 min']);
  assert.deepEqual([0, 42_900, 300_000, -5].map(clock), ['0:00', '0:42', '5:00', '0:00']);
  assert.deepEqual([15, 300, 9999, '60', undefined, 0].map((v) => cleanClaudeLimit(v)), [15, 300, 300, 300, 300, 300]);
  assert.equal(cleanClaudeLimit('x', 60), 60);
});

test('a call that ends in time is not cancelled', async () => {
  let cancels = 0;
  const c = limited(async () => 'rows', 50, async () => { cancels++; }, 5);
  assert.equal(await c.result, 'rows');
  await c.ended; await wait(80);
  c.stop('late');
  assert.equal(cancels, 0);
  const bad = limited(async () => { throw new Error('syntax'); }, 50, async () => { cancels++; });
  await assert.rejects(bad.result, /syntax/);
  await bad.ended;
  assert.equal(cancels, 0);
});

test('over the limit: answers at once, cancels until the query has ended', async () => {
  let cancels = 0, end!: () => void;
  // The first cancel is lost, the second one ends the query.
  const c = limited((stopped) => new Promise<string>((_, no) => { end = () => no(new Error('killed ' + stopped())); }), 20, async () => { if (++cancels === 2) end(); }, 5);
  await assert.rejects(c.result, /time limit set in Rowlight/);
  await c.ended;
  assert.equal(cancels, 2);
  await wait(30);
  assert.equal(cancels, 2);
});

test('stopped by the user', async () => {
  let end!: () => void;
  const c = limited(() => new Promise<string>((_, no) => { end = () => no(new Error('killed')); }), 5000, async () => end(), 5);
  c.stop('user'); c.stop('again');
  await assert.rejects(c.result, /^Error: user$/);
  await c.ended;
});
