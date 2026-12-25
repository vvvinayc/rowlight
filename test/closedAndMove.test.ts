import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addClosed, forConnections, MAX_CLOSED, readClosed } from '../src/shared/closedTabs';
import { cleanMoveData, tabsToOpen } from '../src/shared/moveFile';

const tab = (sql: string, connId = 'c1', extra = {}) => ({ connId, title: 't', sql, index: 0, ...extra });

test('closed tabs: the last ones are kept, empty tabs are not', () => {
  let l = addClosed([], [tab(' \n'), tab('select 1'), tab('', 'c1', { filePath: 'C:/x.sql' })]);
  assert.equal(l.length, 2);
  for (let i = 0; i < 30; i++) l = addClosed(l, [tab('q' + i)]);
  assert.equal(l.length, MAX_CLOSED);
  assert.equal(l[l.length - 1].sql, 'q29');
  assert.equal(addClosed([tab('x'.repeat(3e6))], [tab('y'.repeat(3e6))]).length, 1);
  assert.deepEqual(forConnections([tab('a'), tab('b', 'gone')], ['c1']).map((t) => t.sql), ['a']);
});

test('closed tabs: odd stored data does not break the start', () => {
  assert.deepEqual(readClosed('{bad'), []);
  assert.deepEqual(readClosed(null), []);
  assert.equal(readClosed(JSON.stringify([tab('a'), { x: 1 }, null])).length, 1);
});

test('move file: only known fields come in', () => {
  const d = cleanMoveData({
    saved: [{ name: ' q ', sql: 'select\n 1', uses: 2.7, evil: 1 }, { name: 'no sql' }], tabs: [{ connId: 'a', title: '', sql: 'x', filePath: 'C:/old.sql' }, { connId: 1, sql: 'x' }],
    settings: { selectLimit: 500, zoomLevel: 3, other: 1 }, theme: 'pink',
  });
  assert.deepEqual(d.saved.map((q) => [q.name, q.sql, q.uses, 'evil' in q]), [['q', 'select\n 1', 2, false]]);
  assert.deepEqual(d.tabs, [{ connId: 'a', title: 'SQL', sql: 'x', named: undefined }]);
  assert.deepEqual(d.settings, { selectLimit: 500 });
  assert.equal(d.theme, undefined);
  assert.deepEqual(cleanMoveData(null), { saved: [], tabs: [], settings: {}, theme: undefined });
});

test('move file: tabs go to the connections here, and are not opened twice', () => {
  const tabs = [{ connId: 'old', title: 'a', sql: '1' }, { connId: 'old', title: 'b', sql: '2' }, { connId: 'missing', title: 'c', sql: '3' }];
  assert.deepEqual(tabsToOpen(tabs, { old: 'new' }, [{ connId: 'new', sql: '1' }]).map((t) => [t.connId, t.sql]), [['new', '2']]);
});
