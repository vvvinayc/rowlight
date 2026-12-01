import { test } from 'node:test';
import assert from 'node:assert/strict';
import { numericColumns, pivot, pivotSql } from '../src/shared/pivot';

const COLS = ['id', 'state', 'bank', 'status', 'balance'];
const DATA = [
  ['1', 'ACTIVE', 'Haryana', 'OK', '100.50'],
  ['2', 'INACTIVE', 'IRCS', 'OK', '200.00'],
  ['3', 'INACTIVE', 'IRCS', 'FAIL', '50'],
  ['4', 'INACTIVE', 'Dhanei', 'OK', '10'],
  ['5', null, 'Dhanei', 'OK', null],
];

test('one row field, count', () => {
  const r = pivot(COLS, DATA, { rows: [1], cols: [], values: [{ agg: 'count', field: 0 }] });
  assert.deepEqual(r.columns, ['state', 'Count']);
  assert.deepEqual(r.rows, [['ACTIVE', 1], ['INACTIVE', 3], [null, 1], ['Total', 5]]);
});

test('two row levels get sub-totals; two values side by side', () => {
  const r = pivot(COLS, DATA, { rows: [1, 2], cols: [], values: [{ agg: 'count', field: 0 }, { agg: 'sum', field: 4 }] });
  assert.deepEqual(r.columns, ['state', 'bank', 'Count', 'Sum of balance']);
  assert.deepEqual(r.rows, [
    ['ACTIVE', 'Haryana', 1, '100.50'],
    ['ACTIVE Total', '', 1, '100.50'],
    ['INACTIVE', 'Dhanei', 1, '10.00'],
    ['INACTIVE', 'IRCS', 2, '250.00'],
    ['INACTIVE Total', '', 3, '260.00'],
    [null, 'Dhanei', 1, null],
    ['NULL Total', '', 1, null],
    ['Total', '', 5, '360.50'],
  ]);
  assert.deepEqual(r.totalRows, [1, 4, 6, 7]);
});

test('two column fields combine; values per combination', () => {
  const r = pivot(COLS, DATA, { rows: [1], cols: [2, 3], values: [{ agg: 'count', field: 0 }] });
  assert.deepEqual(r.columns, ['state', 'Dhanei · OK', 'Haryana · OK', 'IRCS · FAIL', 'IRCS · OK', 'Total']);
  assert.deepEqual(r.rows[1], ['INACTIVE', 1, null, 1, 1, 3]);
});

test('numeric columns for Sum, ids last', () => {
  assert.deepEqual(numericColumns(COLS, DATA), [4, 0]);
});

test('GROUP BY SQL with several fields', () => {
  const sql = pivotSql('SELECT * from x;', COLS, { rows: [1, 2], cols: [3], values: [{ agg: 'count', field: 0 }, { agg: 'sum', field: 4 }] }, [['FAIL'], ['OK']], 'mysql');
  assert.match(sql, /COUNT\(CASE WHEN p\.`status` = 'FAIL' THEN 1 END\) AS `FAIL · Count`/);
  assert.match(sql, /SUM\(CASE WHEN p\.`status` = 'OK' THEN p\.`balance` END\) AS `OK · Sum of balance`/);
  assert.match(sql, /GROUP BY p\.`state`, p\.`bank`/);
});

test('each cell knows the rows behind it; filters before pivoting', async () => {
  const { applyPivotFilters, distinctValues } = await import('../src/shared/pivot');
  const r = pivot(COLS, DATA, { rows: [1, 2], cols: [3], values: [{ agg: 'count', field: 0 }] });
  // row 0: ACTIVE / Haryana; its sub-total row; grand total row
  assert.deepEqual(r.rowKeys[0], ['ACTIVE', 'Haryana']);
  assert.deepEqual(r.rowKeys[r.totalRows[0]], ['ACTIVE']);
  assert.deepEqual(r.rowKeys[r.rowKeys.length - 1], []);
  assert.deepEqual(r.colKeys, [null, null, ['FAIL'], ['OK'], []]);
  const f = applyPivotFilters(DATA, [{ field: 1, values: ['INACTIVE', null] }]);
  assert.equal(f.length, 4);
  assert.deepEqual(distinctValues(DATA, 2), [{ value: 'Dhanei', count: 2 }, { value: 'IRCS', count: 2 }, { value: 'Haryana', count: 1 }]);
});
