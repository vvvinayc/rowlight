// What a table column accepts, as far as the grid can know it before saving: ENUM values, NOT NULL, unique, binary.
// Pure, unit tested.

import type { ColumnInfo, EditColumn } from './types';

/** The allowed values of "enum('NEW','IN PROGRESS')"; undefined for other types. */
export function enumValues(type: string): string[] | undefined {
  if (!/^enum\s*\(/i.test(type)) return undefined;
  return [...type.matchAll(/'((?:[^']|'')*)'/g)].map((m) => m[1].replace(/''/g, "'"));
}

/** The allowed value a text stands for (upper / lower case does not matter, as in MySQL); undefined when there is none. */
export function enumMatch(values: string[], text: unknown): string | undefined {
  const t = String(text).trimEnd();
  return values.find((v) => v === t) ?? values.find((v) => v.toLowerCase() === t.toLowerCase());
}

/** Values the database computes itself: they cannot be written, not even in a copy of the row. */
export const isGenerated = (extra: string) => /\b(VIRTUAL|STORED|PERSISTENT)\b/i.test(extra);

/** The rules worth checking for one column; undefined when there are none. */
export function columnRules(c: ColumnInfo): EditColumn | undefined {
  const r: EditColumn = {};
  const list = enumValues(c.type);
  if (list) r.enum = list;
  if (c.auto) r.auto = true;
  if (!c.nullable) r.notNull = true;
  if (c.key === 'UNI') r.unique = true;
  // Only when the driver reports defaults (MySQL): otherwise nothing is claimed.
  if (!c.nullable && c.auto === false && c.hasDefault === false) r.needsValue = true;
  if (/(blob|binary)/i.test(c.type)) r.binary = true;
  return Object.keys(r).length ? r : undefined;
}

export const shortList = (values: string[], max = 6) => values.slice(0, max).join(', ') + (values.length > max ? `, … (${values.length} values)` : '');

/** "7", 7 and "007" are the same number; long ids are compared as text (they do not fit a JS number). */
const plain = (v: unknown) => {
  const s = v === null || v === undefined ? '\u0000' : String(v);
  return s.length <= 15 && /^-?\d+(\.\d+)?$/.test(s) ? String(Number(s)) : s;
};

/** How many of the new rows (their keys) are not among the shown rows. */
export function countHidden(keys: Record<string, unknown>[], columnMap: (string | null)[], rows: unknown[][]): number {
  if (!keys.length) return 0;
  const names = Object.keys(keys[0]);
  const at = names.map((n) => columnMap.indexOf(n));
  const shown = new Set(rows.map((r) => at.map((i) => plain(r[i])).join('\u0001')));
  return keys.filter((k) => !shown.has(names.map((n) => plain(k[n])).join('\u0001'))).length;
}
