// Pending row edits of the editable results of a tab: cell edits, deleted rows and new rows. They are kept per result
// object, so edits of one result can never end up on another result or on the next run.
// Nothing touches the database until the user clicks "Save" in the pending-changes panel.

import { useCallback, useRef, useState } from 'react';
import type { ChangeSet, ResultSet, RowValues } from '../../shared/types';
import { enumMatch, shortList } from '../../shared/columnRules';

export interface GridEditApi {
  isEditableCol(c: number): boolean;
  value(r: number, c: number): unknown;
  isDirty(r: number, c: number): boolean;
  rowState(r: number): 'deleted' | 'inserted' | undefined;
  setCell(r: number, c: number, v: unknown): void;
  /** The values an ENUM column allows (undefined: any other column, or the check is switched off). */
  enumOf(c: number): { values: string[]; nullable: boolean } | undefined;
  /** What is wrong with a changed cell, before saving. */
  problemAt(r: number, c: number): string | undefined;
  toggleDelete(rows: number[]): void;
  /** Adds an empty row right below row `after` (at the end when left out). Returns the new row's index. */
  addRow(after?: number): number;
  /** Adds copies of the rows as new rows (primary key left empty) right below row `after`. Returns the first new row's index. */
  duplicateRows(rows: number[], after?: number): number;
  /** Number of rows that came from the database (new rows come after them in the index space). */
  baseCount: number;
  /** New rows shown below each row (key: row index, -1: at the end). */
  placed: Map<number, number[]>;
  /** INSERT / UPDATE / DELETE statements for the rows (current values), for copying. Nothing is executed. */
  sqlFor(kind: SqlKind, rows: number[]): ChangeSet;
}

export type SqlKind = 'insert' | 'update' | 'delete';

export interface PendingItem {
  kind: 'update' | 'insert' | 'delete';
  row: number;
  label: string;
  /** Which row this is, in a few words (error messages). */
  short: string;
  /** Likely or certain trouble when saving. stop: do not even try. */
  problems: { col: number; text: string; stop?: boolean }[];
}

interface InsertedRow {
  values: unknown[];
  touched: Set<number>;
  /** Shown right below this database row (-1: at the end). */
  after: number;
  /** Binary columns that had a value in the copied row; the grid does not have the bytes. */
  notCopied?: number[];
}

const fmt = (v: unknown) => (v === null || v === undefined ? 'NULL' : typeof v === 'number' ? String(v) : `'${String(v)}'`);

export interface RowEditState {
  edits: Map<number, Map<number, unknown>>;
  deleted: Set<number>;
  inserted: InsertedRow[];
}

const EMPTY: RowEditState = { edits: new Map(), deleted: new Set(), inserted: [] };

export type RowEdits = ReturnType<typeof rowEdits>;

/** Pending edits of every result of a tab. checks: look for values the database will not take (Settings). The returned function gives the edits of one result. */
export function useResultEdits(checks: boolean): (rs: ResultSet) => RowEdits {
  const [states] = useState<WeakMap<ResultSet, RowEditState>>(() => new WeakMap());
  const [version, bump] = useState(0);
  // Same rows and same edits: the same object again, so the grid does not recompute on every render.
  const cache = useRef(new WeakMap<ResultSet, { base: unknown[][]; state: RowEditState; checks: boolean; value: RowEdits }>());
  return useCallback((rs: ResultSet) => {
    const state = states.get(rs) ?? EMPTY;
    const hit = cache.current.get(rs);
    if (hit && hit.base === rs.rows && hit.state === state && hit.checks === checks) return hit.value;
    const value = rowEdits(rs, state, (fn) => { states.set(rs, fn(states.get(rs) ?? EMPTY)); bump((x) => x + 1); }, checks);
    cache.current.set(rs, { base: rs.rows, state, checks, value });
    return value;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [states, version, checks]);
}

export function rowEdits(rs: Pick<ResultSet, 'rows' | 'edit'>, state: RowEditState, update: (fn: (s: RowEditState) => RowEditState) => void, checks = true) {
  const { rows: baseRows, edit } = rs;
  const { edits, deleted, inserted } = state;
  const n = baseRows.length;
  const setEdits = (fn: (m: RowEditState['edits']) => RowEditState['edits']) => update((s) => ({ ...s, edits: fn(s.edits) }));
  const setDeleted = (fn: (d: RowEditState['deleted']) => RowEditState['deleted']) => update((s) => ({ ...s, deleted: fn(s.deleted) }));
  const setInserted = (fn: (l: InsertedRow[]) => InsertedRow[]) => update((s) => ({ ...s, inserted: fn(s.inserted) }));
  const reset = () => update(() => EMPTY);

  const rows = inserted.length ? baseRows.concat(inserted.map((r) => r.values)) : baseRows;

  const keyOf = (r: number): RowValues => {
    const key: RowValues = {};
    for (const k of edit!.keyColumns) key[k] = baseRows[r]?.[edit!.columnMap.indexOf(k)];
    return key;
  };

  // Where each new row shows: below its database row, in list order (-1: at the end).
  const placed = new Map<number, number[]>();
  inserted.forEach((row, i) => {
    const k = row.after >= 0 && row.after < n ? row.after : -1;
    const list = placed.get(k);
    if (list) list.push(n + i); else placed.set(k, [n + i]);
  });

  const rule = (c: number) => { const col = edit?.columnMap[c]; return col ? edit!.rules?.[col] : undefined; };
  const colName = (c: number) => edit!.columnMap[c]!;

  /** What the database will refuse, or store differently, as far as the column types tell. */
  const problems = new Map<number, PendingItem['problems']>();
  if (edit && checks && (edits.size || inserted.length)) {
    const add = (r: number, p: PendingItem['problems'][number]) => { const l = problems.get(r); if (l) l.push(p); else problems.set(r, [p]); };
    const checkCell = (r: number, c: number, v: unknown) => {
      const list = rule(c)?.enum;
      if (list && v !== null && v !== undefined && enumMatch(list, v) === undefined) {
        add(r, { col: c, stop: true, text: `${colName(c)} cannot be '${String(v).slice(0, 40)}'. Allowed: ${shortList(list)}` });
      }
    };
    for (const [r, cells] of edits) {
      if (deleted.has(r)) continue;
      for (const [c, v] of cells) {
        checkCell(r, c, v);
        if (v === null && rule(c)?.notNull) add(r, { col: c, text: `${colName(c)} cannot be NULL` });
      }
    }
    // Values that must be different in every row: a copied row still has the old one.
    const unique = inserted.length ? edit.columnMap.flatMap((col, c) => (col && (rule(c)?.unique || (edit.keyColumns.length === 1 && edit.keyColumns[0] === col)) ? [c] : [])) : [];
    const taken = new Map(unique.map((c) => {
      const count = new Map<string, number>();
      const put = (v: unknown) => { if (v !== null && v !== undefined) count.set(String(v), (count.get(String(v)) ?? 0) + 1); };
      baseRows.forEach((row, r) => { if (!deleted.has(r)) put(edits.get(r)?.has(c) ? edits.get(r)!.get(c) : row[c]); });
      for (const row of inserted) put(row.values[c]);
      return [c, count] as const;
    }));
    inserted.forEach((row, i) => {
      const r = n + i;
      for (const c of row.touched) checkCell(r, c, row.values[c]);
      for (const c of unique) {
        const v = row.values[c];
        if (v !== null && v !== undefined && taken.get(c)!.get(String(v))! > 1) add(r, { col: c, text: `${colName(c)} must be unique, and '${String(v).slice(0, 40)}' is already in another row` });
      }
      edit.columnMap.forEach((col, c) => {
        if (col && rule(c)?.needsValue && (row.values[c] === null || row.values[c] === undefined)) add(r, { col: c, text: `${col} needs a value` });
      });
      for (const c of row.notCopied ?? []) if (!row.touched.has(c)) add(r, { col: c, text: `${colName(c)} holds binary data and was not copied` });
    });
  }

  /** Puts new rows right below row `after` (a database row or a new row). Returns the first new row's index. */
  function place(newRows: InsertedRow[], after?: number): number {
    if (after !== undefined && after >= n && inserted[after - n]) {
      // Below a new row: same spot, right after it in the list.
      const j = after - n;
      const anchor = inserted[j].after;
      const rowsHere = newRows.map((x) => ({ ...x, after: anchor }));
      setInserted((list) => [...list.slice(0, j + 1), ...rowsHere, ...list.slice(j + 1)]);
      return n + j + 1;
    }
    const anchor = after !== undefined && after >= 0 && after < n ? after : -1;
    setInserted((list) => [...list, ...newRows.map((x) => ({ ...x, after: anchor }))]);
    return n + inserted.length;
  }

  const api: GridEditApi | undefined = (() => {
    if (!edit) return undefined;
    const cur = (r: number, c: number) => (r < n ? (edits.get(r)?.has(c) ? edits.get(r)!.get(c) : baseRows[r]?.[c]) : inserted[r - n]?.values[c]);
    const keys = new Set(edit.keyColumns);
    return {
      isEditableCol: (c) => edit.columnMap[c] != null,
      value: (r, c) => (r < n ? (edits.get(r)?.has(c) ? edits.get(r)!.get(c) : baseRows[r]?.[c]) : inserted[r - n]?.values[c]),
      isDirty: (r, c) => (r < n ? !!edits.get(r)?.has(c) : !!inserted[r - n]?.touched.has(c)),
      enumOf: (c) => { const x = rule(c); return checks && x?.enum ? { values: x.enum, nullable: !x.notNull } : undefined; },
      problemAt: (r, c) => problems.get(r)?.find((p) => p.col === c)?.text,
      rowState: (r) => (r >= n ? 'inserted' : deleted.has(r) ? 'deleted' : undefined),
      setCell: (r, c, v) => {
        if (edit.columnMap[c] == null) return;
        if (r >= n) {
          setInserted((list) => list.map((row, i) => (i === r - n
            ? { ...row, values: row.values.map((x, j) => (j === c ? v : x)), touched: new Set(row.touched).add(c) }
            : row)));
          return;
        }
        setEdits((m) => {
          const next = new Map(m);
          const cells = new Map(next.get(r) ?? []);
          // Editing back to the original value removes the change.
          if (v === baseRows[r]?.[c] || (v !== null && baseRows[r]?.[c] !== null && String(v) === String(baseRows[r]?.[c]))) cells.delete(c);
          else cells.set(c, v);
          if (cells.size) next.set(r, cells);
          else next.delete(r);
          return next;
        });
      },
      toggleDelete: (rs) => {
        const newOnes = rs.filter((r) => r >= n).map((r) => r - n);
        if (newOnes.length) setInserted((list) => list.filter((_, i) => !newOnes.includes(i)));
        const base = rs.filter((r) => r < n);
        if (base.length) {
          setDeleted((d) => {
            const next = new Set(d);
            const allDeleted = base.every((r) => next.has(r));
            for (const r of base) (allDeleted ? next.delete(r) : next.add(r));
            return next;
          });
        }
      },
      addRow: (after) => place([{ values: edit.columnMap.map(() => null), touched: new Set(), after: -1 }], after),
      duplicateRows: (rs, after) => {
        const others = edit.columnMap.map((col, c) => (col && !keys.has(col) ? c : -1)).filter((c) => c >= 0);
        // Binary columns show as shortened hex text: writing that text back would not be a copy.
        const copyCols = others.filter((c) => !rule(c)?.binary);
        const copies = rs.map((r): InsertedRow => ({
          notCopied: r >= n ? inserted[r - n]?.notCopied : others.filter((c) => rule(c)?.binary && cur(r, c) != null),
          values: edit.columnMap.map((_, c) => (copyCols.includes(c) ? cur(r, c) ?? null : null)),
          touched: new Set(copyCols),
          after: -1,
        }));
        if (!copies.length) return -1;
        return place(copies, after ?? rs[rs.length - 1]);
      },
      baseCount: n,
      placed,
      sqlFor: (kind, rs) => {
        const cs: ChangeSet = { edit, updates: [], inserts: [], deletes: [] };
        const base = rs.filter((r) => r < n); // new rows have no key yet: only INSERT makes sense for them
        if (kind === 'insert') {
          for (const r of rs) {
            const values: RowValues = {};
            edit.columnMap.forEach((col, c) => { if (col) values[col] = cur(r, c) ?? null; });
            cs.inserts.push(values);
          }
        } else if (kind === 'delete') {
          for (const r of base) cs.deletes.push({ key: keyOf(r) });
        } else {
          for (const r of base) {
            const set: RowValues = {};
            edit.columnMap.forEach((col, c) => { if (col && !keys.has(col)) set[col] = cur(r, c) ?? null; });
            cs.updates.push({ key: keyOf(r), set });
          }
        }
        return cs;
      },
    };
  })();

  /** Human-readable list for the pending-changes panel. */
  const pending: PendingItem[] = (() => {
    if (!edit) return [];
    const out: PendingItem[] = [];
    const keyText = (r: number) => edit.keyColumns.map((k) => `${k}=${fmt(baseRows[r]?.[edit.columnMap.indexOf(k)])}`).join(', ');
    for (const r of [...deleted].sort((a, b) => a - b)) out.push({ kind: 'delete', row: r, label: `Delete row ${keyText(r)}`, short: `Delete ${keyText(r)}`, problems: [] });
    for (const [r, cells] of [...edits].sort((a, b) => a[0] - b[0])) {
      if (deleted.has(r)) continue;
      const parts = [...cells].map(([c, v]) => `${edit.columnMap[c]}: ${fmt(baseRows[r]?.[c])} → ${fmt(v)}`);
      out.push({ kind: 'update', row: r, label: `Update ${keyText(r)} · ${parts.join(' · ')}`, short: `Row ${keyText(r)}`, problems: problems.get(r) ?? [] });
    }
    inserted.forEach((row, i) => {
      const parts = [...row.touched].map((c) => `${edit.columnMap[c]}=${fmt(row.values[c])}`);
      const no = inserted.length > 1 ? ` ${i + 1}` : '';
      out.push({ kind: 'insert', row: n + i, short: `New row${no}`, problems: problems.get(n + i) ?? [], label: `Insert new row${no && no + ':'} ${parts.length ? parts.join(', ') : '(all defaults)'}` });
    });
    return out;
  })();

  function revert(item: PendingItem) {
    if (item.kind === 'delete') setDeleted((d) => { const x = new Set(d); x.delete(item.row); return x; });
    if (item.kind === 'update') setEdits((m) => { const x = new Map(m); x.delete(item.row); return x; });
    if (item.kind === 'insert') setInserted((list) => list.filter((_, i) => i !== item.row - n));
  }

  /** The change set sent to the main process. */
  function changeSet(): ChangeSet | null {
    if (!edit) return null;
    const c: ChangeSet = { edit, updates: [], inserts: [], deletes: [] };
    for (const r of deleted) c.deletes.push({ key: keyOf(r) });
    for (const [r, cells] of edits) {
      if (deleted.has(r)) continue;
      const set: RowValues = {};
      for (const [col, v] of cells) set[edit.columnMap[col]!] = v;
      c.updates.push({ key: keyOf(r), set });
    }
    for (const row of inserted) {
      const values: RowValues = {};
      for (const col of row.touched) values[edit.columnMap[col]!] = row.values[col];
      c.inserts.push(values);
    }
    return c;
  }

  return { rows, api, pending, revert, reset, changeSet };
}
