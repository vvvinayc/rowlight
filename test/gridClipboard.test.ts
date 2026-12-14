import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cellsToHtml, cellsToText, keepLineEnds, textToCells } from '../src/shared/gridClipboard';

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

const tds = (html: string) => [...html.matchAll(/<td style="([^"]*)">(.*?)<\/td>/g)].map((m) => ({ style: m[1], html: m[2] }));

test('table: borders on every cell, a heading only when copied with headers', () => {
  const rows = [['id', 'name'], [1, 'x']];
  const withHead = cellsToHtml(rows, true);
  assert.equal(withHead.match(/<th /g)?.length, 2);
  assert.equal(withHead.match(/border:1px solid/g)?.length, 4);
  assert.equal(cellsToHtml(rows, false).match(/<th /g), null);
});

test('table: values are escaped, so a value can never become HTML', () => {
  const html = cellsToHtml([['<img src=x onerror="a()">', 'a & b']], false);
  assert.ok(!html.includes('<img'));
  assert.ok(html.includes('&lt;img src=x onerror=&quot;a()&quot;&gt;') && html.includes('a &amp; b'));
});

test('table: ids with leading zeros and long numbers stay text, real numbers stay numbers', () => {
  const [zero, long, dec, int] = tds(cellsToHtml([['00123', '12345678901234567890', '100.50', 1234567]], false));
  assert.ok(zero.style.includes("'\\@'") && long.style.includes("'\\@'"));
  assert.ok(dec.style.includes("'0.00'"));
  assert.ok(int.style.includes("'0'"));
});

test('table: one text value makes the whole column text; NULL and the heading do not', () => {
  const styles = (rows: unknown[][], head: boolean) => tds(cellsToHtml(rows, head)).map((t) => t.style.includes("'\\@'"));
  assert.deepEqual(styles([['1'], ['007']], false), [true, true]);
  assert.deepEqual(styles([['amount'], ['1'], [null]], true), [false, false]);
});

test('table: line breaks stay in the cell, spaces are kept', () => {
  const [c] = tds(cellsToHtml([['a\r\nb  c', 'x']], false));
  assert.equal(c.html, 'a<br style="mso-data-placement:same-cell">b<span style="mso-spacerun:yes">&nbsp;&nbsp;</span>c');
});

test('table: numbers never turn into ######## in a normal Excel column', () => {
  const formats = (v: string) => tds(cellsToHtml([[v, 'x']], false))[0].style.match(/mso-number-format:'([^']*)'/)![1];
  assert.equal(formats('500.00'), '0.00');
  assert.equal(formats('1234567.50'), 'General'); // an amount stays a number
  assert.equal(formats('9876543210'), '\\@'); // phone and account numbers show in full
  assert.equal(formats('291040238251'), '\\@');
});
