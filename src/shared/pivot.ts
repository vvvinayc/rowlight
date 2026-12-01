// Pivot of result rows, like an Excel pivot table: several Rows (levels, with sub-totals), several Columns
// (combined headers) and several Values (Count / Sum / Avg / Min / Max). Works on the rows already loaded; also builds
// the equivalent GROUP BY SQL. Pure, unit tested.

export type Agg = 'count' | 'sum' | 'avg' | 'min' | 'max';
export interface PivotValue { agg: Agg; field: number }

export interface PivotSpec {
  /** Column indexes to group rows by, outer level first. */
  rows: number[];
  /** Column indexes whose value combinations become columns (may be empty). */
  cols: number[];
  values: PivotValue[];
}

export type PivotCell = string | number | null;

export interface PivotResult {
  columns: string[];
  rows: PivotCell[][];
  /** Indexes (into rows) of sub-total and total rows, for styling. */
  totalRows: number[];
  /** Distinct column combinations were cut to this many. */
  truncatedColumns: boolean;
  /** The column-field value combinations shown, e.g. [['FIXED_EMI','OK'], …] (for the SQL version). */
  colValues: string[][];
  /** Per output row: the values of the row fields it stands for (leaf: all, sub-total: the first ones, total: none). */
  rowKeys: (string | null)[][];
  /** Per output column: null for the row-field columns, else the column-field values it stands for ([] = all). */
  colKeys: ((string | null)[] | null)[];
}

/** A filter on the rows before pivoting: keep rows whose field value is one of `values` (null = NULL). */
export interface PivotFilter { field: number; values: (string | null)[] }

export function applyPivotFilters(data: unknown[][], filters: PivotFilter[]): unknown[][] {
  const active = filters.filter((f) => f.values.length);
  if (!active.length) return data;
  const sets = active.map((f) => ({ field: f.field, set: new Set(f.values.map((v) => (v === null ? NULLK : v))) }));
  return data.filter((r) => sets.every((f) => f.set.has(key(r[f.field]))));
}

/** Distinct values of a field with how many rows have each, most common first (for the filter checklist). */
export function distinctValues(data: unknown[][], field: number, max = 500): { value: string | null; count: number }[] {
  const m = new Map<string, number>();
  for (const r of data) { const k = key(r[field]); m.set(k, (m.get(k) ?? 0) + 1); }
  return [...m.entries()].sort((a, b) => b[1] - a[1] || cmp(a[0], b[0])).slice(0, max).map(([k, count]) => ({ value: k === NULLK ? null : k, count }));
}

export const MAX_PIVOT_COLS = 60;
const NULLK = '\u0000NULL';
const key = (v: unknown) => (v === null || v === undefined ? NULLK : v instanceof Date ? v.toISOString() : String(v));
const show = (k: string) => (k === NULLK ? 'NULL' : k);
const cmp = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });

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
  /** dec: decimals for the whole value column (so 10 and 100.50 show as 10.00 and 100.50). */
  result(agg: Agg, colDec = this.dec): PivotCell {
    if (agg === 'count') return this.count;
    if (!this.nums) return null;
    const d = Math.min(colDec, 6);
    if (agg === 'sum') return this.sum.toFixed(d);
    if (agg === 'min') return this.min.toFixed(d);
    if (agg === 'max') return this.max.toFixed(d);
    return (this.sum / this.nums).toFixed(Math.max(2, d));
  }
}

export function valueLabel(v: PivotValue, columns: string[]): string {
  return v.agg === 'count' ? 'Count' : `${{ sum: 'Sum', avg: 'Avg', min: 'Min', max: 'Max' }[v.agg]} of ${columns[v.field]}`;
}

/** Accumulators for one output row: per column combination and per value, plus row totals per value. */
class Bucket {
  cells = new Map<string, Acc[]>();
  total: Acc[];
  constructor(private n: number) { this.total = Array.from({ length: n }, () => new Acc()); }
  add(colKey: string | null, vals: unknown[]) {
    vals.forEach((v, i) => this.total[i].add(v));
    if (colKey === null) return;
    let c = this.cells.get(colKey);
    if (!c) this.cells.set(colKey, (c = Array.from({ length: this.n }, () => new Acc())));
    vals.forEach((v, i) => c![i].add(v));
  }
}

export function pivot(columns: string[], data: unknown[][], spec: PivotSpec): PivotResult {
  const values = spec.values.length ? spec.values : [{ agg: 'count' as Agg, field: 0 }];
  const hasCols = spec.cols.length > 0;
  const colKeyOf = (r: unknown[]) => spec.cols.map((c) => key(r[c])).join('\u0001');
  let colKeys: string[] = [];
  if (hasCols) {
    const seen = new Set<string>();
    for (const r of data) seen.add(colKeyOf(r));
    colKeys = [...seen].sort((a, b) => {
      const pa = a.split('\u0001'), pb = b.split('\u0001');
      for (let i = 0; i < pa.length; i++) { const c = cmp(pa[i], pb[i]); if (c) return c; }
      return 0;
    });
  }
  const truncatedColumns = colKeys.length > MAX_PIVOT_COLS;
  const shown = colKeys.slice(0, MAX_PIVOT_COLS);

  // One bucket per full row key, one per prefix (sub-totals) and one grand total.
  const levels = spec.rows.length;
  const leaf = new Map<string, { vals: string[]; b: Bucket }>();
  const prefix = new Map<string, Bucket>();
  const grand = new Bucket(values.length);
  for (const r of data) {
    const ks = spec.rows.map((c) => key(r[c]));
    const vs = values.map((v) => (v.agg === 'count' ? 1 : r[v.field]));
    const ck = hasCols ? colKeyOf(r) : null;
    const lk = ks.join('\u0001');
    let e = leaf.get(lk);
    if (!e) leaf.set(lk, (e = { vals: ks, b: new Bucket(values.length) }));
    e.b.add(ck, vs);
    for (let l = 1; l < levels; l++) {
      const pk = l + ':' + ks.slice(0, l).join('\u0001');
      let p = prefix.get(pk);
      if (!p) prefix.set(pk, (p = new Bucket(values.length)));
      p.add(ck, vs);
    }
    grand.add(ck, vs);
  }

  const labels = values.map((v) => valueLabel(v, columns));
  const decs = values.map((v) => (v.agg === 'count' ? 0 : grand.total[values.indexOf(v)].dec));
  const colHead = (ck: string) => ck.split('\u0001').map(show).join(' · ');
  const outCols = [
    ...spec.rows.map((c) => columns[c]),
    ...(hasCols
      ? [...shown.flatMap((ck) => labels.map((l) => (values.length > 1 ? `${colHead(ck)} · ${l}` : colHead(ck)))),
        ...labels.map((l) => (values.length > 1 ? `Total · ${l}` : 'Total'))]
      : labels),
  ];
  const line = (head: PivotCell[], b: Bucket): PivotCell[] => [
    ...head,
    ...(hasCols ? shown.flatMap((ck) => values.map((v, i) => b.cells.get(ck)?.[i].result(v.agg, decs[i]) ?? null)) : []),
    ...values.map((v, i) => b.total[i].result(v.agg, decs[i])),
  ];

  const sorted = [...leaf.values()].sort((a, b) => {
    for (let i = 0; i < a.vals.length; i++) { const c = cmp(a.vals[i], b.vals[i]); if (c) return c; }
    return 0;
  });
  const out: PivotCell[][] = [];
  const totalRows: number[] = [];
  const rowKeys: (string | null)[][] = [];
  const raw = (k: string) => (k === NULLK ? null : k);
  const subtotal = (l: number, ks: string[]) => {
    const b = prefix.get(l + ':' + ks.slice(0, l).join('\u0001'));
    if (!b) return;
    totalRows.push(out.length);
    rowKeys.push(ks.slice(0, l).map(raw));
    out.push(line([...ks.slice(0, l - 1).map(show), `${show(ks[l - 1])} Total`, ...Array(levels - l).fill('')], b));
  };
  sorted.forEach((g, i) => {
    rowKeys.push(g.vals.map(raw));
    out.push(line(g.vals.map((k) => (k === NULLK ? null : k)), g.b));
    const next = sorted[i + 1];
    // Close the levels whose value changes after this row (deepest first), like Excel sub-totals.
    for (let l = levels - 1; l >= 1; l--) {
      const changes = !next || next.vals.slice(0, l).join('\u0001') !== g.vals.slice(0, l).join('\u0001');
      if (changes) subtotal(l, g.vals);
    }
  });
  if (sorted.length > 1 || levels === 0) {
    totalRows.push(out.length);
    rowKeys.push([]);
    out.push(line(levels ? ['Total', ...Array(levels - 1).fill('')] : [], grand));
  }
  const outColKeys: ((string | null)[] | null)[] = [
    ...spec.rows.map(() => null),
    ...(hasCols ? [...shown.flatMap((ck) => values.map(() => ck.split('').map(raw))), ...values.map(() => [])] : values.map(() => [])),
  ];
  return { columns: outCols, rows: out, totalRows, truncatedColumns, colValues: shown.map((ck) => ck.split('').map(show)), rowKeys, colKeys: outColKeys };
}

/** Columns that hold numbers (for Sum / Avg / Min / Max), ids last. */
export function numericColumns(columns: string[], data: unknown[][]): number[] {
  const sample = data.slice(0, 500);
  const nums = columns.map((_, c) => c).filter((c) => {
    let seen = 0;
    for (const r of sample) {
      const v = r[c];
      if (v === null || v === undefined || v === '') continue;
      if (!num(v)) return false;
      seen++;
    }
    return seen > 0;
  });
  const idLike = (c: number) => /(^id$|_id$|^id_|code$|_no$|number$|phone|mobile|pincode|year$)/i.test(columns[c]);
  return [...nums.filter((c) => !idLike(c)), ...nums.filter(idLike)];
}

/** The same pivot as a GROUP BY query over the original statement, to run on the whole table (no sub-totals). */
export function pivotSql(sql: string, columns: string[], spec: PivotSpec, colKeys: string[][], dialect: 'mysql' | 'mssql'): string {
  const q = (name: string) => (dialect === 'mysql' ? '`' + name.replace(/`/g, '``') + '`' : '[' + name.replace(/]/g, ']]') + ']');
  const lit = (v: string) => "'" + v.replace(/'/g, "''") + "'";
  const values = spec.values.length ? spec.values : [{ agg: 'count' as Agg, field: 0 }];
  const fn = (v: PivotValue) => (v.agg === 'count' ? 'COUNT' : v.agg.toUpperCase());
  const expr = (v: PivotValue) => (v.agg === 'count' ? '1' : `p.${q(columns[v.field])}`);
  const rowCols = spec.rows.map((c) => `p.${q(columns[c])}`);
  const lines: string[] = [];
  for (const ck of colKeys.slice(0, MAX_PIVOT_COLS)) {
    const cond = spec.cols.map((c, i) => (ck[i] === 'NULL' ? `p.${q(columns[c])} IS NULL` : `p.${q(columns[c])} = ${lit(ck[i])}`)).join(' AND ');
    for (const v of values) {
      const name = ck.join(' · ') + (values.length > 1 ? ' · ' + valueLabel(v, columns) : '');
      lines.push(`  ${fn(v)}(CASE WHEN ${cond} THEN ${expr(v)} END) AS ${q(name)}`);
    }
  }
  for (const v of values) {
    const name = spec.cols.length ? (values.length > 1 ? 'Total · ' + valueLabel(v, columns) : 'Total') : valueLabel(v, columns);
    lines.push(`  ${fn(v)}(${v.agg === 'count' ? '*' : expr(v)}) AS ${q(name)}`);
  }
  const body = sql.trim().replace(/;\s*$/, '');
  const group = rowCols.length ? `\nGROUP BY ${rowCols.join(', ')}\nORDER BY ${rowCols.join(', ')}` : '';
  return `SELECT\n${rowCols.length ? '  ' + rowCols.join(', ') + ',\n' : ''}${lines.join(',\n')}\nFROM (\n${body}\n) p${group};`;
}
