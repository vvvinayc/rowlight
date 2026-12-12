// Grid cells ⇄ clipboard text, the way Excel does it: cells separated by tabs, rows by line breaks, and a value that
// itself contains a tab or a line break inside "…" (quotes doubled). Pure, unit tested.

const text = (v: unknown) => (v === null || v === undefined ? '' : String(v));

const quoted = (s: string) => (/[\t\r\n]/.test(s) || s.startsWith('"') ? '"' + s.replace(/"/g, '""') + '"' : s);

/** One cell: exactly the value (line breaks kept). Several cells: a block Excel and Rowlight can paste. */
export function cellsToText(rows: unknown[][]): string {
  if (rows.length === 1 && rows[0].length === 1) return text(rows[0][0]);
  return rows.map((r) => r.map((v) => quoted(text(v))).join('\t')).join('\r\n');
}

/** Clipboard text as rows of cells. "…" around a whole cell keeps its tabs and line breaks. */
export function textToCells(raw: string): string[][] {
  const s = raw.replace(/\r?\n$/, '');
  const rows: string[][] = [[]];
  let i = 0;
  for (;;) {
    let cell: string | null = null;
    if (s[i] === '"') {
      // Quoted only when the closing quote really ends the cell; otherwise the quote is part of the text.
      let j = i + 1;
      let out = '';
      while (j < s.length) {
        if (s[j] !== '"') { out += s[j++]; continue; }
        if (s[j + 1] === '"') { out += '"'; j += 2; continue; }
        break;
      }
      const next = s[j + 1];
      if (j < s.length && (next === undefined || next === '\t' || next === '\n' || (next === '\r' && s[j + 2] === '\n'))) { cell = out; i = j + 1; }
    }
    if (cell === null) {
      let j = i;
      while (j < s.length && s[j] !== '\t' && s[j] !== '\n' && !(s[j] === '\r' && s[j + 1] === '\n')) j++;
      cell = s.slice(i, j);
      i = j;
    }
    rows[rows.length - 1].push(cell);
    if (i >= s.length) return rows;
    if (s[i] === '\t') { i++; continue; }
    i += s[i] === '\r' ? 2 : 1;
    rows.push([]);
  }
}

/** Text boxes turn every line break into "\n"; give back the kind the value had (Windows "\r\n" stays "\r\n"). */
export function keepLineEnds(original: string, edited: string): string {
  return /\r\n/.test(original) ? edited.replace(/\r?\n/g, '\r\n') : edited;
}
