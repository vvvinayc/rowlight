// Generate SQL → INSERT: which columns go into the statement. Pure, unit tested.

import type { EditInfo, RowValues } from './types';

/** Columns that keep track of a row (version, created / updated …). Only the name tells, so this is a guess. */
export function isTrackingColumn(name: string): boolean {
  const n = name.replace(/([a-z\d])([A-Z])/g, '$1_$2').toLowerCase();
  return /^((row|lock)?_?version|opt_?lock)$/.test(n) ||
    /^(last_?)?(created?|creation|updated?|modified|modification|edited)(_?(at|on|by|date|time|datetime|timestamp|ts|user|id))*$/.test(n) ||
    /^(date|time)_?(created|updated|modified)$/.test(n);
}

export interface InsertColumns {
  /** All columns that can be written, as shown in the result. */
  all: string[];
  /** Filled by the database (AUTO_INCREMENT / IDENTITY). */
  auto: string[];
  tracking: string[];
  /** NULL in every one of the rows. */
  empty: string[];
}

export function insertColumns(edit: EditInfo, rows: RowValues[]): InsertColumns {
  const all = edit.columnMap.filter((c): c is string => !!c);
  return {
    all,
    auto: all.filter((c) => edit.rules?.[c]?.auto),
    tracking: all.filter((c) => !edit.rules?.[c]?.auto && isTrackingColumn(c)),
    empty: rows.length ? all.filter((c) => rows.every((r) => r[c] === null || r[c] === undefined)) : [],
  };
}

/** The rows with only the columns that are switched on. */
export const keepColumns = (rows: RowValues[], all: string[], off: ReadonlySet<string>): RowValues[] =>
  rows.map((r) => Object.fromEntries(all.filter((c) => !off.has(c)).map((c) => [c, r[c]])));

/**
 * Columns that are left out although the table wants a value.
 * sure: the database has no default for them. maybe: SQL Server, where Rowlight does not read the defaults.
 */
export function missingValues(edit: EditInfo, off: ReadonlySet<string>, mssql: boolean): { sure: string[]; maybe: string[] } {
  const out = { sure: [] as string[], maybe: [] as string[] };
  for (const c of off) {
    const r = edit.rules?.[c];
    if (r?.needsValue) out.sure.push(c);
    else if (mssql && r?.notNull && !r.auto) out.maybe.push(c);
  }
  return out;
}

/** "a, b, c" broken into lines of about `width` characters. Works on whole items, so a value is never cut. */
export function wrapItems(items: string[], indent: string, width = 72): string {
  const lines: string[] = [];
  let line = '';
  items.forEach((item, i) => {
    const text = item + (i < items.length - 1 ? ',' : '');
    if (line && line.length + 1 + text.length > width) { lines.push(line); line = text; } else line += (line ? ' ' : '') + text;
  });
  if (line) lines.push(line);
  return lines.join('\n' + indent);
}
