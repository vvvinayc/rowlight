import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoFolder, envRank, splitFolder } from '../src/shared/folders';

const NAMES = ['KGFS DR', 'KGFS LP Production', 'Preprod KGFS 2', 'Prod UAT KGFS', 'KGFS Production', 'KGFS Perdix UAT', 'ClientB Prod', 'ClientB DR'];
const f = (n: string) => autoFolder(n, NAMES);

test('client from the shared word, product from the rest', () => {
  assert.equal(f('KGFS DR'), 'KGFS');
  assert.equal(f('KGFS LP Production'), 'KGFS / LP');
  assert.equal(f('Preprod KGFS 2'), 'KGFS');
  assert.equal(f('Prod UAT KGFS'), 'KGFS');
  assert.equal(f('KGFS Perdix UAT'), 'KGFS / Perdix');
  assert.equal(f('ClientB Prod'), 'ClientB');
  assert.equal(autoFolder('Production', NAMES), 'Other');
  assert.equal(autoFolder('Lonely Server', NAMES), 'Lonely');
});

test('split and order', () => {
  assert.deepEqual(splitFolder('KGFS / LP'), ['KGFS', 'LP']);
  assert.deepEqual(splitFolder('KGFS'), ['KGFS', '']);
  assert.deepEqual(splitFolder(''), ['Other', '']);
  const order = ['Preprod KGFS 2', 'KGFS DR', 'Prod UAT KGFS', 'KGFS Production'].sort((a, b) => envRank(a) - envRank(b));
  assert.deepEqual(order, ['KGFS Production', 'KGFS DR', 'Prod UAT KGFS', 'Preprod KGFS 2']);
});
