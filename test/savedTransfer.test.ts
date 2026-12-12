import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clashes, fromFile, merge, mergeText, toFile, type SavedLike } from '../src/shared/savedTransfer';

const Q = (id: string, name: string, sql: string, uses = 0): SavedLike => ({ id, name, sql, connName: 'KGFS DR', created: 1, used: 2, uses });
let n = 0;
const id = () => 'new' + ++n;
const mine = [Q('1', 'Loans', 'select 1'), Q('2', 'Users', 'select\r\n2', 5)];

test('export and import again: nothing changes', () => {
  const r = merge(mine, fromFile(toFile(mine)), 'both', id);
  assert.deepEqual(r.list, mine);
  assert.equal(r.skipped, 2);
});

test('line breaks, use count and connection survive the file', () => {
  const r = merge([], fromFile(toFile(mine)), 'both', id);
  assert.equal(r.added, 2);
  assert.equal(r.list[1].sql, 'select\r\n2');
  assert.equal(r.list[1].uses, 5);
  assert.equal(r.list[1].connName, 'KGFS DR');
});

test('same name, other SQL: both kept, or replaced', () => {
  const incoming = fromFile(toFile([Q('9', 'loans', 'select 99'), Q('8', 'New one', 'select 3')]));
  assert.deepEqual(clashes(mine, incoming), ['loans']);
  const both = merge(mine, incoming, 'both', id);
  assert.deepEqual(both.list.map((q) => q.name), ['Loans', 'Users', 'loans (2)', 'New one']);
  assert.equal(mergeText(both), '1 imported, 1 kept as copies');
  assert.equal(merge(both.list, incoming, 'both', id).list.length, 4); // the same file again adds nothing
  const rep = merge(mine, incoming, 'replace', id);
  assert.equal(rep.list[0].sql, 'select 99');
  assert.equal(rep.list[0].id, '1');
  assert.equal(mine[0].sql, 'select 1'); // the input is not changed
});

test('other files are refused; broken entries are dropped', () => {
  assert.throws(() => fromFile('nope'), /not valid JSON/);
  assert.throws(() => fromFile('{"format":"sqlclient-connections","connections":[]}'), /not a saved-queries export/);
  assert.deepEqual(fromFile('{"format":"rowlight-saved-queries","queries":[{"name":"x"},{"name":" a ","sql":"select 1","uses":"9"}]}'),
    [{ name: 'a', sql: 'select 1', connName: undefined, created: 0, used: 0, uses: 0 }]);
});
