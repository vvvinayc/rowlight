import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addPin, MAX_PINS, pinTime, type PinnedResult } from '../src/shared/pins';
import type { ResultSet } from '../src/shared/types';

const R = (v: unknown): ResultSet => ({ columns: ['id'], rows: [[v]], limitApplied: false, edit: {} as any });

test('a pin keeps its own copy, without editing', () => {
  const rs = R('00123');
  const [p] = addPin([], rs, 'loans', 5, true)!;
  rs.rows.push(['later']);
  assert.deepEqual(p.rs.rows, [['00123']]);
  assert.equal(p.rs.edit, undefined);
  assert.ok(rs.edit);
  assert.equal(p.rs.limitApplied, true);
});

test('the same result is pinned once; the sixth pin is refused, none is dropped', () => {
  const a = R(1);
  let pins: PinnedResult[] = addPin([], a, 'a', 0, false)!;
  assert.equal(addPin(pins, a, 'a', 0, false), pins);
  for (let i = 1; i < MAX_PINS; i++) pins = addPin(pins, R(i), 'x', 0, false)!;
  assert.equal(pins.length, MAX_PINS);
  assert.equal(addPin(pins, R(9), 'x', 0, false), null);
  assert.equal(new Set(pins.map((p) => p.id)).size, MAX_PINS);
  // an id is not used twice while pins are open
  const next = addPin(pins.slice(1), R(9), 'x', 0, false)!;
  assert.equal(new Set(next.map((p) => p.id)).size, MAX_PINS);
});

test('time with seconds', () => {
  assert.equal(pinTime(new Date(2026, 0, 2, 9, 5, 7).getTime()), '09:05:07');
});
