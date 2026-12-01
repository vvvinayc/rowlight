import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pivot, pivotSql } from '../src/shared/pivot';

const COLS = ['status', 'schedule_impact_type', 'principal_balance'];
const DATA = [
  ['COMPLETED', 'FIXED_EMI', '18901.62'],
  ['COMPLETED', 'FIXED_EMI', '33379.62'],
  ['COMPLETED_ROI_AMENDMENT_NOT_REQUIRED', 'FIXED_EMI', '102049.51'],
  ['COMPLETED', 'FIXED_TENURE', '100.00'],
  [null, 'FIXED_EMI', '5'],
];

test('count by one field', () => {
  const r = pivot(COLS, DATA, { rows: [0], col: -1, agg: 'count', value: 0 });
  assert.deepEqual(r.columns, ['status', 'Count']);
  assert.deepEqual(r.rows, [['COMPLETED', 3], ['COMPLETED_ROI_AMENDMENT_NOT_REQUIRED', 1], [null, 1], ['Total', 5]]);
});

test('sum spread into columns, with totals', () => {
  const r = pivot(COLS, DATA, { rows: [0], col: 1, agg: 'sum', value: 2 });
  assert.deepEqual(r.columns, ['status', 'FIXED_EMI', 'FIXED_TENURE', 'Total']);
  assert.deepEqual(r.rows[0], ['COMPLETED', '52281.24', '100.00', '52381.24']);
  assert.deepEqual(r.rows[r.rows.length - 1], ['Total', '154335.75', '100.00', '154435.75']);
});

test('GROUP BY SQL for the whole table', () => {
  const sql = pivotSql('SELECT * from financialForms.x;', COLS, { rows: [0], col: 1, agg: 'count', value: 0 }, ['FIXED_EMI', 'NULL'], 'mysql');
  assert.match(sql, /COUNT\(CASE WHEN p\.`schedule_impact_type` = 'FIXED_EMI' THEN 1 END\) AS `FIXED_EMI`/);
  assert.match(sql, /p\.`schedule_impact_type` IS NULL/);
  assert.match(sql, /FROM \(\nSELECT \* from financialForms\.x\n\) p\nGROUP BY p\.`status`/);
});
