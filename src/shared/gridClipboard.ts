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

// ---------- the same cells as a table with borders (HTML), for Excel, Teams, Outlook, Word ----------

const NUMBER = /^-?(0|[1-9]\d{0,14})(\.\d{1,10})?$/;
/** A number Excel keeps exactly: at most 15 digits and no leading zero (so ids like 00123 stay text). */
const isNumber = (v: unknown) => typeof v === 'number' || (typeof v === 'string' && NUMBER.test(v) && v.replace(/[-.]/g, '').length <= 15);
const DATE = /^\d{4}-\d\d-\d\d$/;
const DATE_TIME = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/;

// Excel does not widen a column on paste and shows ######## for a formatted number that does not fit (about 8 characters).
const EXCEL_FITS = 8;

/** wide: numbers too long for a fixed format; Excel's General format then still shows them. */
type Kind = 'number' | 'wide' | 'date' | 'datetime' | 'text';

function columnKind(rows: unknown[][], c: number): Kind {
  const vals = rows.map((r) => r[c]).filter((v) => v !== null && v !== undefined && v !== '');
  if (!vals.length) return 'text';
  if (vals.every(isNumber)) {
    const all = vals.map(String);
    if (all.every((s) => s.length <= EXCEL_FITS)) return 'number';
    // Long whole numbers are phone and account numbers: as text they show in full. Amounts stay numbers (for SUM).
    return all.some((s) => /^-?\d{9,}$/.test(s)) && !all.some((s) => s.includes('.')) ? 'text' : 'wide';
  }
  if (vals.every((v) => DATE.test(String(v)))) return 'date';
  if (vals.every((v) => DATE_TIME.test(String(v)))) return 'datetime';
  return 'text';
}

/** Excel's number format, so it shows the value as Rowlight does (no 1.23E+11, no lost zeros, no local date format). */
function excelFormat(kind: Kind, s: string): string {
  if (kind === 'text') return '\\@';
  if (kind === 'wide') return 'General';
  if (kind === 'date') return 'yyyy\\-mm\\-dd';
  if (kind === 'datetime') return 'yyyy\\-mm\\-dd\\ hh\\:mm\\:ss';
  const m = /^-?\d+(?:\.(\d+))?$/.exec(s);
  return !m ? 'General' : m[1] ? '0.' + '0'.repeat(m[1].length) : '0';
}

function htmlText(s: string): string {
  return s
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
    .replace(/\t/g, '    ')
    // HTML joins several spaces into one; this is how Excel itself keeps them.
    .replace(/^ +| +$| {2,}/gm, (x) => `<span style="mso-spacerun:yes">${'&nbsp;'.repeat(x.length)}</span>`)
    .replace(/\r\n|\r|\n/g, '<br style="mso-data-placement:same-cell">');
}

/** A table with borders; the first row is a shaded heading when `header`. Inline styles only (Teams drops the rest). */
export function cellsToHtml(rows: unknown[][], header: boolean): string {
  const border = 'border:1px solid #808080;padding:2px 6px;';
  const body = header ? rows.slice(1) : rows;
  const kinds = (rows[0] ?? []).map((_, c) => columnKind(body, c));
  const head = header
    ? '<tr>' + rows[0].map((v) => `<th style="${border}background:#D9E1F2;color:#000000;font-weight:bold;text-align:left;mso-number-format:'\\@'">${htmlText(text(v))}</th>`).join('') + '</tr>'
    : '';
  return '<table style="border-collapse:collapse">' + head + body.map((r) => '<tr>' + r.map((v, c) => {
    const s = text(v);
    return `<td style="${border}${kinds[c] === 'number' || kinds[c] === 'wide' ? 'text-align:right;' : ''}mso-number-format:'${excelFormat(kinds[c], s)}'">${htmlText(s)}</td>`;
  }).join('') + '</tr>').join('') + '</table>';
}
