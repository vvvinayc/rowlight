import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cellsToText, keepLineEnds, textToCells } from '../src/shared/gridClipboard';

const SQL = 'SELECT 1 -- first\nUNION ALL\n\tSELECT "x"';

test('one cell is copied exactly, with its line breaks', () => {
  assert.equal(cellsToText([[SQL]]), SQL);
  assert.equal(cellsToText([[null]]), '');
});

test('several cells survive copy + paste, line breaks, tabs and quotes included', () => {
  const block = [['1', SQL, '"quoted"'], ['2', 'a\r\nb', 'it "is"']];
  assert.deepEqual(textToCells(cellsToText(block)), block);
});

test('plain blocks from Excel: rows, tabs, empty cells, trailing line break', () => {
  assert.deepEqual(textToCells('a\tb\r\nc\t\r\n'), [['a', 'b'], ['c', '']]);
  assert.deepEqual(textToCells('one'), [['one']]);
  assert.deepEqual(textToCells(''), [['']]);
  assert.deepEqual(textToCells('a\n\nb'), [['a'], [''], ['b']]);
});

test('Excel puts a multi-line cell in quotes: it stays one cell', () => {
  assert.deepEqual(textToCells('"line 1\nline ""2"""\r\n'), [['line 1\nline "2"']]);
});

test('a quote that does not enclose the whole cell is just text', () => {
  assert.deepEqual(textToCells('"a" and b\tc'), [['"a" and b', 'c']]);
  assert.deepEqual(textToCells('"open\tc'), [['"open', 'c']]);
});

test('Windows line ends are kept when a value is edited', () => {
  assert.equal(keepLineEnds('a\r\nb', 'a\nb2\nc'), 'a\r\nb2\r\nc');
  assert.equal(keepLineEnds('a\nb', 'a\nb2'), 'a\nb2');
});
