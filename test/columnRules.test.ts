import { test } from 'node:test';
import assert from 'node:assert/strict';
import { columnRules, countHidden, enumMatch, enumValues, isGenerated } from '../src/shared/columnRules';
import { buildEditInfo, buildStatements, newRowKeys, selectByKeys } from '../src/main/editing';
import { rowEdits, type RowEditState } from '../src/renderer/components/useRowEdits';
import type { ChangeSet, ColumnInfo, EditInfo } from '../src/shared/types';

const cols: ColumnInfo[] = [
  { name: 'id', type: 'bigint(20)', nullable: false, key: 'PRI', auto: true, hasDefault: false },
  { name: 'status', type: "enum('NEW','IN PROGRESS','DONE')", nullable: true, key: '', auto: false, hasDefault: false },
  { name: 'ref_no', type: 'varchar(20)', nullable: true, key: 'UNI', auto: false, hasDefault: false },
  { name: 'branch', type: 'varchar(20)', nullable: false, key: '', auto: false, hasDefault: false },
  { name: 'total', type: 'decimal(12,2)', nullable: true, key: '', auto: false, hasDefault: false, generated: true },
  { name: 'photo', type: 'longblob', nullable: true, key: '', auto: false, hasDefault: false },
];
const edit = buildEditInfo('db', 'loans', cols, cols.map((c) => c.name)) as EditInfo;

function store(rows: unknown[][], checks = true) {
  let state: RowEditState = { edits: new Map(), deleted: new Set(), inserted: [] };
  return () => rowEdits({ rows, edit } as any, state, (fn) => { state = fn(state); }, checks);
}
const rows = () => [[1, 'NEW', 'R1', 'adyar', '5.00', '0xFFD8'], [2, 'DONE', 'R2', 'porur', '6.00', null]];

test('enum values: quotes, commas and brackets inside a value', () => {
  assert.deepEqual(enumValues("enum('NEW','it''s, ok','a(b)','')"), ['NEW', "it's, ok", 'a(b)', '']);
  assert.equal(enumValues('varchar(20)'), undefined);
  assert.equal(enumValues("set('a','b')"), undefined);
});

test('enum match: case does not matter, anything else is refused', () => {
  assert.equal(enumMatch(['NEW', 'DONE'], 'done'), 'DONE');
  assert.equal(enumMatch(['a', 'A'], 'A'), 'A');
  for (const bad of ['', '1', 'NE', 'DONE2']) assert.equal(enumMatch(['NEW', 'DONE'], bad), undefined);
  assert.equal(enumMatch(['', 'X'], ''), '');
});

test('computed columns cannot be written; a default of MySQL 8 is not a computed column', () => {
  assert.ok(isGenerated('VIRTUAL GENERATED') && isGenerated('STORED GENERATED') && !isGenerated('DEFAULT_GENERATED on update CURRENT_TIMESTAMP') && !isGenerated('auto_increment'));
  assert.deepEqual(edit.columnMap, ['id', 'status', 'ref_no', 'branch', null, 'photo']);
  assert.equal(edit.rules!.id.needsValue, undefined);
  assert.equal(edit.rules!.branch.needsValue, true);
  assert.equal(columnRules({ name: 'x', type: 'int', nullable: false })!.needsValue, undefined); // SQL Server: unknown, nothing claimed
});

test('duplicates: copied unique value, binary and missing values are pointed out; the computed column is not sent', () => {
  const s = store(rows());
  s().api!.duplicateRows([0]);
  let p = s().pending[0];
  assert.deepEqual(p.problems.map((x) => x.col), [2, 5]);
  assert.ok(!p.problems.some((x) => x.stop));
  assert.deepEqual(s().changeSet()!.inserts, [{ status: 'NEW', ref_no: 'R1', branch: 'adyar' }]);
  s().api!.setCell(2, 2, 'R9');
  s().api!.setCell(2, 3, null);
  p = s().pending[0];
  assert.deepEqual(p.problems.map((x) => x.text), ['branch needs a value', 'photo holds binary data and was not copied']);
  // Two copies with the same new number clash with each other.
  s().api!.duplicateRows([2]);
  assert.equal(s().pending.filter((x) => x.problems.some((q) => /unique/.test(q.text))).length, 2);
});

test('a wrong enum value stops the save; with the check off nothing is said', () => {
  for (const checks of [true, false]) {
    const s = store(rows(), checks);
    s().api!.setCell(0, 1, 'CLOSED');
    assert.equal(!!s().pending[0].problems[0]?.stop, checks);
    assert.equal(!!s().api!.enumOf(1), checks);
    s().api!.setCell(0, 1, null);
    assert.equal(s().pending[0].problems.length, 0);
  }
});

test('error labels name the row', () => {
  const c: ChangeSet = { edit, deletes: [{ key: { id: 1 } }], updates: [{ key: { id: 2 }, set: { branch: 'x' } }], inserts: [{ branch: 'a' }, { branch: 'b' }] };
  assert.deepEqual(buildStatements('mysql', c).map((x) => x.label), ['Delete id=1', 'Row id=2', 'New row 1 of 2', 'New row 2 of 2']);
});

test('keys of new rows, and the SELECT that shows them', () => {
  const c: ChangeSet = { edit, deletes: [], updates: [], inserts: [{ branch: 'a' }, { id: '7', branch: 'b' }] };
  assert.deepEqual(newRowKeys(c, [101, undefined]), [{ id: 101 }, { id: '7' }]);
  assert.deepEqual(newRowKeys(c, []), [null, { id: '7' }]); // SQL Server: the number is not known
  assert.equal(selectByKeys('mysql', edit, [{ id: 101 }, { id: '7' }]), "SELECT * FROM `db`.`loans`\nWHERE `id` IN (101, '7')");
  const two = { ...edit, table: 'dbo.t', keyColumns: ['a', 'b'] };
  assert.equal(selectByKeys('mssql', two, [{ a: 1, b: "x'y" }]), "SELECT * FROM [db].[dbo].[t]\nWHERE ([a] = 1 AND [b] = N'x''y')");
});

test('hidden new rows: numbers and text of the same key are equal, long ids exactly', () => {
  const map = ['name', 'id'];
  assert.equal(countHidden([{ id: 101 }, { id: 102 }], map, [['a', '101'], ['b', 5]]), 1);
  assert.equal(countHidden([{ id: '9007199254740993' }], map, [['a', '9007199254740992']]), 1);
  assert.equal(countHidden([], map, []), 0);
});
