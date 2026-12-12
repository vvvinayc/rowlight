// SQL that lost its line breaks ("… , 4 -- old row     UNION ALL SELECT 5 …") cannot be formatted or run: the first "--"
// turns everything after it into a comment. This finds where each comment most likely ended. It is a guess, so the
// result is always shown to the user first. Pure, unit tested.

export interface OneLineFix { sql: string; comments: string[] }

const KEYWORD = /^(?:select|from|where|and|or|on|left|right|inner|cross|full|join|union|group|order|having|limit|when|then|else|end|as|insert|update|delete|set|values|with)\b/i;
const MAX_ENDS = 12;
const MAX_STEPS = 4000;
const MAX_FORMATS = 30;

/** Index after the string / quoted name / block comment starting at i, or i when there is none. */
function skipQuoted(s: string, i: number): number {
  const q = s[i];
  if (q === '/' && s[i + 1] === '*') { const e = s.indexOf('*/', i + 2); return e < 0 ? s.length : e + 2; }
  if (q !== "'" && q !== '"' && q !== '`') return i;
  for (let j = i + 1; j < s.length; j++) {
    if (s[j] === '\\' && q !== '`') j++;
    else if (s[j] === q) { if (s[j + 1] === q) j++; else return j + 1; }
  }
  return s.length;
}

const isComment = (s: string, i: number) => s[i] === '-' && s[i + 1] === '-' && (i + 2 >= s.length || /\s/.test(s[i + 2]));

/** Places where the comment starting at `start` may end, most likely first. */
function ends(s: string, start: number): number[] {
  const nl = s.indexOf('\n', start);
  const stop = nl < 0 ? s.length : nl;
  const body = start + 2 + (/^\s*/.exec(s.slice(start + 2, stop))![0].length);
  const gaps: number[] = [], closing: number[] = [], words: number[] = [];
  for (let i = body; i < stop;) {
    // Only quotes that start a word and are closed count: "don't" in a comment is not a string.
    if (/['"`]/.test(s[i]) && /[\s(,=]/.test(s[i - 1] ?? ' ')) { const e = skipQuoted(s, i); if (e <= stop) { i = e; continue; } }
    if (/\s/.test(s[i])) {
      const run = /^\s+/.exec(s.slice(i, stop))![0].length;
      const next = s.slice(i + run, stop);
      if (next && i > body) {
        // A line break became one space, and the indentation of the next line is still there.
        if (run >= 2) gaps.push(i);
        else if (/^[),]/.test(next)) closing.push(i);
        else if (KEYWORD.test(next)) words.push(i);
      }
      i += run;
    } else i++;
  }
  // A comment that closes a bracket it never opened, or leaves one open, has swallowed part of the query: try those last.
  const all = [...gaps, ...closing, ...words];
  const whole = new Set(all.filter((e) => balanced(s.slice(body, e))));
  const found = [...all.filter((e) => whole.has(e)), ...all.filter((e) => !whole.has(e))].slice(0, MAX_ENDS);
  // A real line break is where it ends; only a comment running into the end of the text is suspicious.
  return nl < 0 ? [...found, stop] : [stop, ...found];
}

const balanced = (s: string) => {
  let d = 0;
  for (let i = 0; i < s.length;) {
    const j = skipQuoted(s, i);
    if (j > i) { i = j; continue; }
    if (isComment(s, i)) { const e = s.indexOf('\n', i); if (e < 0) break; i = e; continue; }
    if (s[i] === '(') d++;
    if (s[i] === ')' && --d < 0) return false;
    i++;
  }
  return d === 0;
};

/**
 * Ends the comments so that the SQL makes sense again. `works` says whether a candidate can be formatted.
 * Null when there is no such comment, or no way of ending them works.
 */
export function fixOneLineComments(sql: string, works: (sql: string) => boolean): OneLineFix | null {
  let steps = 0, formats = 0;
  const visit = (s: string, from: number, comments: string[], changed: boolean): OneLineFix | null => {
    if (++steps > MAX_STEPS || formats >= MAX_FORMATS) return null;
    let i = from;
    while (i < s.length && !isComment(s, i)) { const j = skipQuoted(s, i); i = j > i ? j : i + 1; }
    if (i >= s.length) {
      if (!changed || !balanced(s)) return null;
      formats++;
      return works(s) ? { sql: s, comments } : null;
    }
    for (const e of ends(s, i)) {
      const here = s.slice(i, e).trim();
      const cut = e < s.length && s[e] !== '\n';
      const rest = s.slice(e).replace(/^\s+/, '');
      const next = cut ? s.slice(0, i).replace(/[ \t]+$/, '') + '\n' + here + '\n' + rest : s;
      const at = cut ? next.length - rest.length : e;
      const r = visit(next, at, [...comments, here], changed || cut);
      if (r) return r;
    }
    return null;
  };
  return visit(sql, 0, [], false);
}
