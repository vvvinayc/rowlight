// Pivot of result rows (like an Excel pivot table): group by row fields, optionally spread one field into columns,
// and aggregate a value. Works on the rows already loaded. Also builds the equivalent GROUP BY SQL. Pure, unit tested.

export type Agg = 'count' | 'sum' | 'avg' | 'min' | 'max';

export interface PivotSpec {
  /** Column indexes to group rows by (1 or 2). */
  rows: number[];
  /** Column index whose values become columns, or -1. */
  col: number;
  agg: Agg;
  /** Column index to aggregate (ignored for count). */
  value: number;
}

export interface PivotResult {
  columns: string[];
  rows: (string | number | null)[][];
  /** Distinct values of the column field were cut to this many columns. */
  truncatedColumns: boolean;
}

const MAX_COLS = 60;
const key = (v: unknown) => (v === null || v === undefined ? '\u0000NULL' : v instanceof Date ? v.toISOString() : String(v));
const label = (k: string) => (k === '\u0000NULL' ? 'NULL' : k);

function num(v: unknown): { n: number; dec: number } | null {
  if (typeof v === 'number') return Number.isFinite(v) ? { n: v, dec: (String(v).split('.')[1] ?? '').length } : null;
  if (typeof v === 'bigint') return { n: Number(v), dec: 0 };
  if (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v.trim())) return { n: Number(v), dec: (v.trim().split('.')[1] ?? '').length };
  return null;
}

class Acc {
  count = 0; nums = 0; sum = 0; min = Infinity; max = -Infinity; dec = 0;
  add(v: unknown) {
    this.count++;
    const x = num(v);
    if (!x) return;
    this.nums++; this.sum += x.n; this.dec = Math.max(this.dec, x.dec);
    if (x.n < this.min) this.min = x.n;
    if (x.n > this.max) this.max = x.n;
  }
  result(agg: Agg): number | string | null {
    if (agg === 'count') return this.count;
    if (!this.nums) return null;
    const d = Math.min(this.dec, 6);
    if (agg === 'sum') return this.sum.toFixed(d);
    if (agg === 'min') return this.min.toFixed(d);
    if (agg === 'max') return this.max.toFixed(d);
    return (this.sum / this.nums).toFixed(Math.max(2, d));
  }
}

export function pivot(columns: string[], data: unknown[][], spec: PivotSpec): PivotResult {
  const colKeys: string[] = [];
  if (spec.col >= 0) {
    const seen = new Set<string>();
    for (const r of data) { const k = key(r[spec.col]); if (!seen.has(k)) { seen.add(k); colKeys.push(k); } }
    colKeys.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  }
  const truncatedColumns = colKeys.length > MAX_COLS;
  const shownCols = colKeys.slice(0, MAX_COLS);
  const groups = new Map<string, { vals: unknown[]; cells: Map<string, Acc>; total: Acc }>();
  const grand = { cells: new Map<string, Acc>(), total: new Acc() };
  const acc = (m: Map<string, Acc>, k: string) => { let a = m.get(k); if (!a) m.set(k, (a = new Acc())); return a; };
  for (const r of data) {
    const gk = spec.rows.map((c) => key(r[c])).join('\u0001');
    let g = groups.get(gk);
    if (!g) groups.set(gk, (g = { vals: spec.rows.map((c) => r[c]), cells: new Map(), total: new Acc() }));
    const v = spec.agg === 'count' ? 1 : r[spec.value];
    g.total.add(v); grand.total.add(v);
    if (spec.col >= 0) { const ck = key(r[spec.col]); acc(g.cells, ck).add(v); acc(grand.cells, ck).add(v); }
  }
  const aggName = spec.agg === 'count' ? 'Count' : `${spec.agg[0].toUpperCase() + spec.agg.slice(1)} of ${columns[spec.value]}`;
  const outCols = [...spec.rows.map((c) => columns[c]), ...(spec.col >= 0 ? shownCols.map(label) : []), spec.col >= 0 ? 'Total' : aggName];
  const sorted = [...groups.values()].sort((a, b) => {
    for (let i = 0; i < a.vals.length; i++) {
      const c = key(a.vals[i]).localeCompare(key(b.vals[i]), undefined, { numeric: true });
      if (c) return c;
    }
    return 0;
  });
  const out: (string | number | null)[][] = sorted.map((g) => [
    ...g.vals.map((v) => (v === null || v === undefined ? null : v instanceof Date ? v.toISOString() : String(v))),
    ...(spec.col >= 0 ? shownCols.map((k) => g.cells.get(k)?.result(spec.agg) ?? null) : []),
    g.total.result(spec.agg),
  ]);
  if (sorted.length > 1) {
    out.push([
      'Total', ...spec.rows.slice(1).map(() => ''),
      ...(spec.col >= 0 ? shownCols.map((k) => grand.cells.get(k)?.result(spec.agg) ?? null) : []),
      grand.total.result(spec.agg),
    ]);
  }
  return { columns: outCols, rows: out, truncatedColumns };
}

/** The same pivot as a GROUP BY query over the original statement, to run on the whole table. */
export function pivotSql(sql: string, columns: string[], spec: PivotSpec, colValues: string[], dialect: 'mysql' | 'mssql'): string {
  const q = (name: string) => (dialect === 'mysql' ? '`' + name.replace(/`/g, '``') + '`' : '[' + name.replace(/]/g, ']]') + ']');
  const lit = (v: string) => "'" + v.replace(/'/g, "''") + "'";
  const val = spec.agg === 'count' ? '1' : `p.${q(columns[spec.value])}`;
  const fn = spec.agg === 'count' ? 'COUNT' : spec.agg.toUpperCase();
  const rowCols = spec.rows.map((c) => `p.${q(columns[c])}`);
  const cols = spec.col >= 0
    ? colValues.slice(0, MAX_COLS).map((v) => {
      const cond = v === 'NULL' ? `p.${q(columns[spec.col])} IS NULL` : `p.${q(columns[spec.col])} = ${lit(v)}`;
      return `  ${fn}(CASE WHEN ${cond} THEN ${val} END) AS ${q(v)}`;
    })
    : [];
  const total = `  ${fn}(${spec.agg === 'count' ? '*' : val}) AS ${q(spec.col >= 0 ? 'Total' : spec.agg === 'count' ? 'Count' : `${spec.agg} of ${columns[spec.value]}`)}`;
  const body = sql.trim().replace(/;\s*$/, '');
  return `SELECT\n  ${rowCols.join(', ')},\n${[...cols, total].join(',\n')}\nFROM (\n${body}\n) p\nGROUP BY ${rowCols.join(', ')}\nORDER BY ${rowCols.join(', ')};`;
}
