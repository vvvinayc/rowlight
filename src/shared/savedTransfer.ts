// Saved queries as a file: what is written, what is accepted, and how an import joins the existing list. Pure, unit tested.

export interface SavedLike { id: string; name: string; sql: string; connName?: string; created: number; used: number; uses: number }

const FORMAT = 'rowlight-saved-queries';
const MAX_QUERIES = 10_000;

export function toFile(list: SavedLike[], now = new Date()): string {
  return JSON.stringify({
    format: FORMAT, version: 1, exportedAt: now.toISOString(),
    queries: list.map(({ name, sql, connName, created, used, uses }) => ({ name, sql, connName, created, used, uses })),
  }, null, 2);
}

/** The queries of an exported file; only known fields with the right types. Throws a readable error. */
export function fromFile(text: string): Omit<SavedLike, 'id'>[] {
  let v: any;
  try { v = JSON.parse(text); } catch { throw new Error('This file is not a saved-queries export (not valid JSON).'); }
  if (v?.format !== FORMAT || !Array.isArray(v.queries)) throw new Error('This file is not a saved-queries export from Rowlight.');
  const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? x : 0);
  return v.queries.slice(0, MAX_QUERIES)
    .filter((q: any) => typeof q?.name === 'string' && q.name.trim() && typeof q.sql === 'string' && q.sql.trim())
    .map((q: any) => ({
      name: q.name.trim().slice(0, 200), sql: q.sql,
      connName: typeof q.connName === 'string' ? q.connName.slice(0, 200) : undefined,
      created: num(q.created), used: num(q.used), uses: Math.floor(num(q.uses)),
    }));
}

const key = (s: string) => s.trim().toLowerCase();
const sameSql = (a: string, b: string) => a.replace(/\r\n/g, '\n').trim() === b.replace(/\r\n/g, '\n').trim();

/** Same name as an existing query, but other SQL. */
export function clashes(list: SavedLike[], incoming: Omit<SavedLike, 'id'>[]): string[] {
  return incoming.filter((q) => list.some((x) => key(x.name) === key(q.name)) && !list.some((x) => key(x.name) === key(q.name) && sameSql(x.sql, q.sql))).map((q) => q.name);
}

export interface MergeResult { list: SavedLike[]; added: number; skipped: number; copies: number; replaced: number }

/** onClash "both": the imported one becomes "name (2)"; "replace": its SQL replaces the existing one's. */
export function merge(list: SavedLike[], incoming: Omit<SavedLike, 'id'>[], onClash: 'both' | 'replace', newId: () => string): MergeResult {
  const out = list.map((q) => ({ ...q }));
  const r = { added: 0, skipped: 0, copies: 0, replaced: 0 };
  const taken = (n: string) => out.find((x) => key(x.name) === key(n));
  for (const q of incoming) {
    const same = taken(q.name);
    if (!same) { out.push({ ...q, id: newId() }); r.added++; continue; }
    if (sameSql(same.sql, q.sql)) { r.skipped++; continue; }
    if (onClash === 'replace') { same.sql = q.sql; same.connName = q.connName ?? same.connName; r.replaced++; continue; }
    // "name (2)", "name (3)"…; importing the same file twice does not add the same copy again.
    let n = 2, copy: SavedLike | undefined;
    while ((copy = taken(`${q.name} (${n})`)) && !sameSql(copy.sql, q.sql)) n++;
    if (copy) { r.skipped++; continue; }
    out.push({ ...q, id: newId(), name: `${q.name} (${n})` });
    r.copies++;
  }
  return { list: out, ...r };
}

export function mergeText(r: MergeResult): string {
  const parts = [`${r.added} imported`];
  if (r.skipped) parts.push(`${r.skipped} skipped (already there)`);
  if (r.copies) parts.push(`${r.copies} kept as copies`);
  if (r.replaced) parts.push(`${r.replaced} replaced`);
  return parts.join(', ');
}
