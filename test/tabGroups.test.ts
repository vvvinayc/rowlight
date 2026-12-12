import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupTabs, nextConnectionTab, nextTab, tabAfterClose, titleInGroup } from '../src/shared/tabGroups';

const T = (id: string, connId: string) => ({ id, connId, title: id });
const tabs = [T('a1', 'A'), T('b1', 'B'), T('a2', 'A'), T('c1', 'C'), T('b2', 'B')];

test('tabs are grouped by connection, in opening order', () => {
  assert.deepEqual(groupTabs(tabs).map((g) => [g.connId, g.tabs.map((t) => t.id)]), [['A', ['a1', 'a2']], ['B', ['b1', 'b2']], ['C', ['c1']]]);
});

test('Ctrl+Tab stays inside the connection and goes around', () => {
  assert.equal(nextTab(tabs, 'a1', 1)!.id, 'a2');
  assert.equal(nextTab(tabs, 'a2', 1)!.id, 'a1');
  assert.equal(nextTab(tabs, 'b1', -1)!.id, 'b2');
  assert.equal(nextTab(tabs, 'c1', 1)!.id, 'c1');
});

test('next / previous connection opens the tab used last there', () => {
  assert.equal(nextConnectionTab(tabs, 'a1', 1, { B: 'b1' })!.id, 'b1');
  assert.equal(nextConnectionTab(tabs, 'a1', 1, {})!.id, 'b2');
  assert.equal(nextConnectionTab(tabs, 'a1', -1, {})!.id, 'c1');
});

test('closing a tab stays in the connection while it has tabs', () => {
  assert.equal(tabAfterClose(tabs, 'a1')!.id, 'a2');
  assert.equal(tabAfterClose(tabs, 'a2')!.id, 'a1');
  assert.equal(tabAfterClose(tabs, 'c1')!.id, 'b2');
  assert.equal(tabAfterClose([T('x', 'A')], 'x'), undefined);
});

test('default names do not repeat the connection inside its group', () => {
  assert.equal(titleInGroup('Prod UAT KGFS 2', 'Prod UAT KGFS'), 'SQL 2');
  assert.equal(titleInGroup('KGFS loans', 'KGFS'), 'KGFS loans');
  assert.equal(titleInGroup('loan_accounts', 'KGFS'), 'loan_accounts');
});
