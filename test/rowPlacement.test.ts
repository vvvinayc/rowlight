import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rowEdits, type RowEditState } from '../src/renderer/components/useRowEdits';

const rs = {
  rows: [[1, 'a'], [2, 'b'], [3, 'c']],
  edit: { database: 'db', table: 't', columnMap: ['id', 'name'], keyColumns: ['id'] },
} as unknown as Parameters<typeof rowEdits>[0];

/** A tiny store standing in for React state. */
function store() {
  let state: RowEditState = { edits: new Map(), deleted: new Set(), inserted: [] };
  const get = () => rowEdits(rs, state, (fn) => { state = fn(state); });
  return { get };
}

test('a duplicated row is placed right below its row, not at the end', () => {
  const s = store();
  const first = s.get().api!.duplicateRows([0]);
  assert.equal(first, 3);
  const e = s.get();
  assert.deepEqual(e.api!.placed.get(0), [3]);
  assert.deepEqual(e.rows[3], [null, 'a']); // key left empty, other columns copied
  assert.equal(e.api!.baseCount, 3);
});

test('+ Row below a row; without a row it goes to the end', () => {
  const s = store();
  s.get().api!.addRow(1);
  s.get().api!.addRow();
  const e = s.get();
  assert.deepEqual(e.api!.placed.get(1), [3]);
  assert.deepEqual(e.api!.placed.get(-1), [4]);
});

test('duplicating a new row puts the copy right after it', () => {
  const s = store();
  s.get().api!.duplicateRows([0]); // row 3, below row 0
  s.get().api!.addRow(2); // row 4, below row 2
  const at = s.get().api!.duplicateRows([3], 3); // copy of the new row
  assert.equal(at, 4);
  const e = s.get();
  assert.deepEqual(e.api!.placed.get(0), [3, 4]);
  assert.deepEqual(e.api!.placed.get(2), [5]);
  // Editing a new row keeps where it is.
  e.api!.setCell(5, 1, 'z');
  assert.deepEqual(s.get().api!.placed.get(2), [5]);
  assert.equal(s.get().changeSet()!.inserts.length, 3);
});
