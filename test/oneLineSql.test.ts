import { test } from 'node:test';
import assert from 'node:assert/strict';
import { format } from 'sql-formatter';
import { fixOneLineComments } from '../src/shared/oneLineSql';

const works = (s: string) => { try { format(s, { language: 'mysql' }); return true; } catch { return false; } };

test('comments end where the next line began (indentation is still there), or before the closing bracket', () => {
  const sql = "WITH p AS (     SELECT 1 AS n, 'a' AS t     UNION ALL SELECT 2, 'b'     -- UNION ALL SELECT 4, 'Rejected cases'     UNION ALL SELECT 3, 'c'    --  UNION ALL SELECT 8, 'Disbursed' ) SELECT     p.n,     p.t FROM p ORDER BY p.n";
  assert.equal(works(sql), false);
  const r = fixOneLineComments(sql, works)!;
  assert.deepEqual(r.comments, ["-- UNION ALL SELECT 4, 'Rejected cases'", "--  UNION ALL SELECT 8, 'Disbursed'"]);
  assert.ok(works(r.sql));
  // Nothing is added or lost, only line breaks.
  assert.equal(r.sql.replace(/\s+/g, ''), sql.replace(/\s+/g, ''));
  assert.match(r.sql, /\nUNION ALL SELECT 3/);
  assert.match(r.sql, /\n\) SELECT/);
});

test('a comment does not swallow the closing bracket and the next SELECT, even when later brackets even out', () => {
  const sql = "WITH p AS ( SELECT 1 AS n -- UNION ALL SELECT 8, 'Disbursed' ) SELECT p.n, COALESCE(p.n,      0) AS a, COALESCE(p.n,      1) AS b FROM p";
  const r = fixOneLineComments(sql, works)!;
  assert.deepEqual(r.comments, ["-- UNION ALL SELECT 8, 'Disbursed'"]);
});

test('a quote inside a word of the comment is not a string', () => {
  const r = fixOneLineComments("select * from (select id -- don't remove     , name from t) x", works)!;
  assert.deepEqual(r.comments, ["-- don't remove"]);
});

test('"--" inside a string is not a comment; nothing to fix gives null', () => {
  assert.equal(fixOneLineComments("select '-- x' from (t", works), null);
  assert.equal(fixOneLineComments('select 1 from (a', works), null);
  assert.equal(fixOneLineComments('select 1 -- ok\nfrom t', works), null);
});

test('comments that already end at a line break stay as they are', () => {
  const r = fixOneLineComments('select a -- first\n, (select 1 -- second     ) b from t', works)!;
  assert.deepEqual(r.comments, ['-- first', '-- second']);
  assert.match(r.sql, /-- first\n, \(/);
});
