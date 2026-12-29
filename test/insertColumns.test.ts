import test from 'node:test';
import assert from 'node:assert/strict';
import { insertColumns, isTrackingColumn, keepColumns, missingValues, wrapItems } from '../src/shared/insertColumns';
import { buildEditInfo, insertScript, previewStatements } from '../src/main/editing';
import type { ColumnInfo, EditInfo } from '../src/shared/types';

const cols: ColumnInfo[] = [
  { name: 'id', type: 'bigint(20)', nullable: false, key: 'PRI', auto: true, hasDefault: false },
  { name: 'account_no', type: 'varchar(20)', nullable: false, auto: false, hasDefault: false },
  { name: 'phone', type: 'varchar(15)', nullable: true, auto: false, hasDefault: false },
  { name: 'version', type: 'int', nullable: false, auto: false, hasDefault: true },
  { name: 'created_at', type: 'datetime', nullable: true, auto: false, hasDefault: false },
];
const edit = buildEditInfo('lms', 'loans', cols, cols.map((c) => c.name)) as EditInfo;
const row = { id: '7', account_no: '000123456789012345', phone: null, version: 3, created_at: '2026-01-05 10:00:00' };
const cs = (inserts: Record<string, unknown>[], e = edit) => ({ edit: e, updates: [], deletes: [], inserts });

test('tracking columns by name', () => {
  for (const n of ['version', 'row_version', 'created_at', 'createdDate', 'CREATED_BY', 'last_edited_by', 'updated_on', 'lastModifiedDate', 'date_created', 'update_time']) assert.ok(isTrackingColumn(n), n);
  for (const n of ['id', 'app_version', 'creator_name', 'created_loans', 'date', 'updates', 'status', 'conversion', 'user_id']) assert.ok(!isTrackingColumn(n), n);
});

test('groups: auto id, tracking, NULL in every row', () => {
  assert.deepEqual(insertColumns(edit, [row]), { all: cols.map((c) => c.name), auto: ['id'], tracking: ['version', 'created_at'], empty: ['phone'] });
  assert.deepEqual(insertColumns(edit, [row, { ...row, phone: '0400' }]).empty, []);
});

test('left-out columns: sure on MySQL, maybe on SQL Server', () => {
  const off = new Set(['id', 'account_no', 'version']);
  assert.deepEqual(missingValues(edit, off, false), { sure: ['account_no'], maybe: [] });
  const ms = buildEditInfo('lms', 'dbo.loans', cols.map(({ hasDefault, ...c }) => ({ ...c, auto: !!c.auto })), cols.map((c) => c.name)) as EditInfo;
  assert.deepEqual(missingValues(ms, off, true), { sure: [], maybe: ['account_no', 'version'] });
});

test('INSERT text: chosen columns, values exact, nothing cut', () => {
  const all = cols.map((c) => c.name);
  assert.equal(insertScript('mysql', cs(keepColumns([row], all, new Set(['id'])))).join('\n'),
    "INSERT INTO `lms`.`loans`\n  (`account_no`, `phone`, `version`, `created_at`)\nVALUES\n  ('000123456789012345', NULL, 3, '2026-01-05 10:00:00');");
  // Everything on: the same statement as before, only over several lines.
  const flat = (s: string) => s.replace(/\s+/g, ' ').replace(/\( /g, '(');
  assert.equal(flat(insertScript('mysql', cs([row]))[0]), flat(previewStatements('mysql', cs([row]))[0]));
  const note = "it's a, b\nline 2, \\ end";
  assert.ok(insertScript('mysql', cs([{ account_no: note }]))[0].includes("('it''s a, b\nline 2, \\\\ end');"));
});

test('SQL Server: a typed identity needs IDENTITY_INSERT', () => {
  const e = { ...edit, table: 'dbo.loans' };
  const on = insertScript('mssql', cs([row], e));
  assert.equal(on[0], 'SET IDENTITY_INSERT [lms].[dbo].[loans] ON;');
  assert.equal(on.at(-1), 'SET IDENTITY_INSERT [lms].[dbo].[loans] OFF;');
  assert.equal(insertScript('mssql', cs([{ account_no: '1' }], e)).length, 1);
});

test('long lists wrap between items', () => {
  const items = Array.from({ length: 30 }, (_, i) => `\`column_${i}\``);
  const w = wrapItems(items, '   ');
  assert.ok(w.split('\n').length > 2 && w.split('\n').every((l) => l.length <= 86));
  assert.equal(w.replace(/\n\s+/g, ' '), items.join(', '));
  assert.equal(wrapItems(["'" + 'x'.repeat(300) + "'", 'NULL'], '  ').split('\n').length, 2);
});
