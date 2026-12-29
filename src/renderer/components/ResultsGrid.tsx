// Virtual-scrolling results grid: only visible rows are rendered, so 100k+ rows stay fast.
// Features: column select (click header) + sort (header arrow), per-column + quick filter, cell/range selection, copy, CSV/Excel export,
// and inline editing (when the result is editable and the connection is not read-only).

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { cellsToText, keepLineEnds, textToCells } from '../../shared/gridClipboard';
import { pastedList } from '../../shared/pasteList';
import { api, errorText, unwrap } from '../api';
import { copyCells, copyText } from '../clipboard';
import { CopyButton } from './CopyButton';
import { EnumEditor } from './EnumEditor';
import { InsertDialog } from './InsertDialog';
import { enumMatch, shortList } from '../../shared/columnRules';
import { Icon } from './Icon';
import { isMac, mod } from '../platform';
import type { GridEditApi, SqlKind } from './useRowEdits';
import type { ChangeSet } from '../../shared/types';
import { jsonError, jsonTopLevel, looksLikeJson, prettyJson } from '../../shared/jsonFormat';
import { PivotPanel, type DrillCondition, type PivotState } from './PivotPanel';

const ROW_H = 24;
const ROWNUM_W = 56;
const OVERSCAN = 10;

interface Props {
  columns: string[];
  rows: unknown[][];
  /** Changes when a new query result arrives (resets sort, filters, selection). */
  resetKey: unknown;
  exportName: string;
  onStatus?: (msg: string) => void;
  /** Present when the result maps to one table with a primary key. */
  edit?: GridEditApi;
  /** False when the connection is read-only. */
  canEdit?: boolean;
  /** Short text shown in the toolbar about editability. */
  editNote?: string;
  /** The result was cut by the auto-LIMIT and more rows can be fetched. */
  hasMore?: boolean;
  loadingMore?: boolean;
  /** Rows fetched per page (the auto-LIMIT), shown on the button. */
  pageSize?: number;
  onLoadMore?(): void;
  /** Loads every remaining row of a limited result. */
  onLoadAll?(): void;
  /** Pin / unpin this result (own tab, kept while new queries run). */
  onPin?(): void;
  pinned?: boolean;
  /** The statement behind this result and its dialect (for Pivot → Copy as SQL). */
  sql?: string;
  dialect?: 'mysql' | 'mssql';
  /** false: no Pivot button (the pivot result itself). */
  pivot?: boolean;
  /** Turns a change set into readable SQL (no execution). Present when the result maps to one table. */
  onPreviewSql?(cs: ChangeSet, layout?: 'insert'): Promise<string[]>;
  /** Double-click on a cell (row index into `rows`, column index); return true when handled (no value viewer). */
  onCellDoubleClick?(row: number, col: number): boolean;
  /** Opens generated SQL in a new query tab. */
  onOpenSql?(sql: string): void;
}

interface Cell { r: number; c: number }

/** The last single value copied from a grid (line breaks normalised on compare), so Ctrl+V puts it in one cell. */
let lastCellCopied: string | null = null;
const sameText = (a: string, b: string) => a.replace(/\r\n/g, '\n') === b.replace(/\r\n/g, '\n');

const display = (v: unknown) => (v === null || v === undefined ? 'NULL' : String(v));

function compare(a: unknown, b: unknown): number {
  if (a === b) return 0;
  if (a === null || a === undefined) return -1;
  if (b === null || b === undefined) return 1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  const na = Number(a), nb = Number(b);
  if (a !== '' && b !== '' && Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
  return String(a).localeCompare(String(b), undefined, { numeric: true });
}

function initialWidths(columns: string[], rowCount: number, get: (r: number, c: number) => unknown): number[] {
  return columns.map((name, c) => {
    let len = name.length + 2;
    for (let r = 0; r < Math.min(rowCount, 200); r++) len = Math.max(len, display(get(r, c)).length);
    return Math.max(60, Math.min(360, len * 7.5 + 18));
  });
}

/** A number in a cell (numbers, or text like "655.00"), for the totals bar. */
function numberOf(v: unknown): { n: number; dec: number } | null {
  if (typeof v === 'number') return Number.isFinite(v) ? { n: v, dec: (String(v).split('.')[1] ?? '').length } : null;
  if (typeof v === 'bigint') return { n: Number(v), dec: 0 };
  if (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v.trim())) return { n: Number(v), dec: (v.trim().split('.')[1] ?? '').length };
  return null;
}

/** JSON-object columns: detected from the first non-empty values. */
function jsonColumns(columns: string[], rowCount: number, get: (r: number, c: number) => unknown): number[] {
  const out: number[] = [];
  for (let c = 0; c < columns.length; c++) {
    let seen = 0, json = 0;
    for (let r = 0; r < rowCount && seen < 20; r++) {
      const v = get(r, c);
      if (v === null || v === undefined || v === '') continue;
      seen++;
      if (typeof v === 'string' && v.trimStart().startsWith('{') && jsonTopLevel(v)) json++;
      else if (typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date)) json++;
    }
    if (seen && json === seen) out.push(c);
  }
  return out;
}

const asText = (v: unknown) => (typeof v === 'string' ? v : v !== null && typeof v === 'object' && !(v instanceof Date) ? JSON.stringify(v) : null);

export function ResultsGrid(props: Props) {
  const { columns: baseColumns, rows, resetKey, edit: editProp } = props;
  // Cells are read defensively: for one render after a new result the row list can still be the old one.
  const baseGet = (r: number, c: number) => (editProp ? editProp.value(r, c) : rows[r]?.[c]);
  const jsonCols = useMemo(() => jsonColumns(baseColumns, rows.length, baseGet),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [baseColumns, rows]);
  const [expanded, setExpanded] = useState<number[]>([]);
  useEffect(() => setExpanded([]), [baseColumns, resetKey]);

  // JSON → columns: each key of the expanded JSON columns becomes its own column, right after it.
  const derived = useMemo(() => {
    const exp = expanded.filter((c) => jsonCols.includes(c));
    if (!exp.length) return null;
    const cache = new Map<number, Map<number, Record<string, string | null> | null>>();
    const parsed = (r: number, c: number) => {
      let m = cache.get(c);
      if (!m) cache.set(c, (m = new Map()));
      if (!m.has(r)) { const t = asText(baseGet(r, c)); m.set(r, t ? jsonTopLevel(t) : null); }
      return m.get(r)!;
    };
    const cols: { name: string; base: number; get(r: number): unknown }[] = [];
    baseColumns.forEach((name, c) => {
      cols.push({ name, base: c, get: (r) => baseGet(r, c) });
      if (!exp.includes(c)) return;
      const keys: string[] = [];
      for (let r = 0; r < Math.min(rows.length, 5000); r++) for (const k of Object.keys(parsed(r, c) ?? {})) if (!keys.includes(k)) keys.push(k);
      for (const k of keys) cols.push({ name: `${name}.${k}`, base: -1, get: (r) => { const o = parsed(r, c); return o && k in o ? o[k] : null; } });
    });
    return cols;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expanded, jsonCols, baseColumns, rows, editProp]);
  const columns = useMemo(() => (derived ? derived.map((d) => d.name) : baseColumns), [derived, baseColumns]);
  const toggleJson = (c: number) => setExpanded((e) => (e.includes(c) ? e.filter((x) => x !== c) : [...e, c]));
  const baseIndex = (c: number) => (derived ? derived[c]?.base ?? -1 : c);
  return <GridInner {...props} columns={columns} edit={derived ? undefined : editProp}
    getCell={derived ? (r, c) => derived[c].get(r) : undefined}
    jsonCols={jsonCols} expanded={expanded} baseIndex={baseIndex} onToggleJson={toggleJson}
    editNote={derived ? 'JSON shown as columns: editing is off' : props.editNote} />;
}

interface InnerProps extends Props {
  getCell?: (r: number, c: number) => unknown;
  jsonCols: number[];
  expanded: number[];
  baseIndex(c: number): number;
  onToggleJson(c: number): void;
}

function GridInner({ columns, rows, resetKey, exportName, onStatus, edit, canEdit, editNote, hasMore, loadingMore, pageSize, onLoadMore, onLoadAll, onPin, pinned, sql, dialect, pivot = true, onPreviewSql, onOpenSql, onCellDoubleClick, getCell, jsonCols, expanded, baseIndex, onToggleJson }: InnerProps) {
  const [sort, setSort] = useState<{ col: number; dir: 1 | -1 } | null>(null);
  const [filters, setFilters] = useState<string[]>(() => columns.map(() => ''));
  const [quick, setQuick] = useState('');
  /** Right-click → Filter = value / Exclude value (exact match, NULL included). */
  /** Right-click → Filter / Exclude (one value), or the rows behind a pivot cell (one or more values per column). */
  const [valueFilters, setValueFilters] = useState<{ c: number; value: string | null; neg: boolean; values?: (string | null)[] }[]>([]);
  const [menu, setMenu] = useState<{ x: number; y: number; r: number; c: number } | null>(null);
  const [pivotOpen, setPivotOpen] = useState(false);
  // The pivot setup lives here, so "Rows view" and back (or running the query again) keeps it.
  const [pivotState, setPivotState] = useState<PivotState>({ spec: null, filters: [] });
  /** Showing the rows behind a pivot cell: what they are (for the bar with "Back to pivot"). */
  const [drill, setDrill] = useState<string | null>(null);
  const colsKey = useRef(columns.join('\u0001'));
  const val = (r: number, c: number) => (getCell ? getCell(r, c) : edit ? edit.value(r, c) : rows[r]?.[c]);
  const [widths, setWidths] = useState<number[]>(() => initialWidths(columns, rows.length, val));
  const [anchor, setAnchor] = useState<Cell | null>(null);
  const [focus, setFocus] = useState<Cell | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [height, setHeight] = useState(400);
  const [viewer, setViewer] = useState<{ col: string; value: string } | null>(null);
  const [editing, setEditing] = useState<{ r: number; c: number; text: string; /** opened by this key */ typed?: string; changed?: boolean } | null>(null);
  const [large, setLarge] = useState<{ row: number; c: number; original: string; text: string; caret?: number } | null>(null);
  /** Several lines pasted on one cell: ask where they go. */
  const [pasteAsk, setPasteAsk] = useState<{ text: string; lines: number } | null>(null);
  const [generated, setGenerated] = useState<{ title: string; sql: string } | null>(null);
  const [inserting, setInserting] = useState<{ title: string; changes: ChangeSet } | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const editable = !!edit && !!canEdit;
  const rowDrag = useRef(false);

  // Reset state when a new result arrives.
  useEffect(() => {
    setSort(null);
    setFilters(columns.map(() => ''));
    setQuick('');
    setValueFilters([]);
    setMenu(null);
    setDrill(null);
    // Same columns (the same query run again): keep the pivot setup; other columns: start fresh.
    const k = columns.join('\u0001');
    if (k !== colsKey.current) { colsKey.current = k; setPivotState({ spec: null, filters: [] }); setPivotOpen(false); }
    setWidths(initialWidths(columns, rows.length, val));
    setAnchor(null);
    setFocus(null);
    setEditing(null);
    setLarge(null);
    setPasteAsk(null);
    scrollRef.current?.scrollTo(0, 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [columns, resetKey]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setHeight(el.clientHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Visible row indexes after filter + sort.
  const view = useMemo(() => {
    const active = filters.map((f, i) => [i, f.trim().toLowerCase()] as const).filter(([, f]) => f);
    const q = quick.trim().toLowerCase();
    let idx: number[] = [];
    // New (unsaved) rows are not filtered or sorted: each stays right below the row it was added under.
    const base = edit ? edit.baseCount : rows.length;
    for (let r = 0; r < base; r++) {
      let ok = true;
      for (const [c, f] of active) {
        if (!display(val(r, c)).toLowerCase().includes(f)) { ok = false; break; }
      }
      if (ok && q) ok = columns.some((_, c) => display(val(r, c)).toLowerCase().includes(q));
      if (ok) for (const f of valueFilters) {
        const v = val(r, f.c);
        const same = f.values
          ? f.values.includes(v === null || v === undefined ? null : display(v))
          : f.value === null ? v === null || v === undefined : v !== null && v !== undefined && display(v) === f.value;
        if (same === f.neg) { ok = false; break; }
      }
      if (ok) idx.push(r);
    }
    if (sort) {
      const { col, dir } = sort;
      idx = idx.sort((a, b) => dir * compare(val(a, col), val(b, col)));
    }
    if (edit && edit.placed.size) {
      const out: number[] = [];
      for (const r of idx) { out.push(r); const extra = edit.placed.get(r); if (extra) out.push(...extra); }
      // Rows added at the end, or under a row that is filtered out now.
      const shown = new Set(idx);
      for (const [k, list] of edit.placed) if (k === -1 || !shown.has(k)) out.push(...list);
      idx = out;
    }
    return idx;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, filters, quick, sort, edit, getCell, valueFilters]);

  // After + Row / Duplicate: select the first new row once it shows, and scroll to it.
  const focusRow = useRef<number | null>(null);
  useEffect(() => {
    const want = focusRow.current;
    if (want === null) return;
    const vr = view.indexOf(want);
    if (vr < 0) return;
    focusRow.current = null;
    const c = focus?.c ?? 0;
    setAnchor({ r: vr, c });
    setFocus({ r: vr, c });
    setTimeout(() => ensureVisible(vr, c), 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view]);

  const totalW = ROWNUM_W + widths.reduce((a, b) => a + b, 0);
  const first = Math.max(0, Math.floor(scrollTop / ROW_H) - OVERSCAN);
  const last = Math.min(view.length, Math.ceil((scrollTop + height) / ROW_H) + OVERSCAN);

  const sel = anchor && focus ? {
    r1: Math.min(anchor.r, focus.r), r2: Math.max(anchor.r, focus.r),
    c1: Math.min(anchor.c, focus.c), c2: Math.max(anchor.c, focus.c),
  } : null;
  const isSel = (r: number, c: number) => !!sel && r >= sel.r1 && r <= sel.r2 && c >= sel.c1 && c <= sel.c2;
  const selectedRows = () => (sel ? view.slice(sel.r1, sel.r2 + 1) : []);

  /** Click a column name: select the whole column (Shift+Click: up to this column), then Ctrl+C copies it. */
  function selectColumn(c: number, extend: boolean) {
    if (!view.length) return;
    const from = extend && anchor ? anchor.c : c;
    setAnchor({ r: 0, c: from });
    setFocus({ r: view.length - 1, c });
    scrollRef.current?.focus();
    const n = Math.abs(c - from) + 1;
    onStatus?.(`${n === 1 ? `Column ${columns[c]}` : `${n} columns`} selected (${view.length.toLocaleString()} rows): Ctrl+C copies, Ctrl+Shift+C with the header`);
  }
  const colSelected = (c: number) => !!sel && sel.r1 === 0 && sel.r2 === view.length - 1 && view.length > 0 && c >= sel.c1 && c <= sel.c2;

  function clickSort(c: number) {
    setSort((s) => (!s || s.col !== c ? { col: c, dir: 1 } : s.dir === 1 ? { col: c, dir: -1 } : null));
  }

  function startResize(e: React.MouseEvent, c: number) {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startW = widths[c];
    const move = (ev: MouseEvent) => setWidths((w) => w.map((x, i) => (i === c ? Math.max(40, startW + ev.clientX - startX) : x)));
    const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  }

  function selectedCells(withHeaders: boolean): unknown[][] {
    if (!sel) return [];
    const cols = Array.from({ length: sel.c2 - sel.c1 + 1 }, (_, i) => sel.c1 + i);
    const out: unknown[][] = withHeaders ? [cols.map((c) => columns[c])] : [];
    for (let r = sel.r1; r <= sel.r2; r++) out.push(cols.map((c) => val(view[r], c)));
    return out;
  }

  async function copy(withHeaders: boolean) {
    const cells = selectedCells(withHeaders);
    const text = cellsToText(cells);
    if (!text) return;
    let table: boolean;
    try { table = await copyCells(text, cells, withHeaders); } catch (e) { onStatus?.('Not copied: ' + errorText(e)); return; }
    // Pasting this back knows it is one value, whatever line breaks it has.
    lastCellCopied = sel && !withHeaders && sel.r1 === sel.r2 && sel.c1 === sel.c2 ? text : null;
    const n = sel ? (sel.r2 - sel.r1 + 1) * (sel.c2 - sel.c1 + 1) : 0;
    onStatus?.(`Copied ${n} cell${n === 1 ? '' : 's'}${withHeaders ? ' with headers' : ''}${table ? '' : ' (without borders: too many cells)'}`);
  }

  /** Scrolls so the cell (view row r, column c) is fully visible: up/down AND left/right. */
  function ensureVisible(r: number, c?: number) {
    const el = scrollRef.current;
    if (!el) return;
    const top = r * ROW_H;
    const headerH = 2 * ROW_H;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (top + ROW_H > el.scrollTop + el.clientHeight - headerH) el.scrollTop = top + ROW_H - el.clientHeight + headerH;
    if (c === undefined) return;
    // The row-number column is sticky on the left, so the visible data area starts after it.
    const left = ROWNUM_W + widths.slice(0, c).reduce((a, b) => a + b, 0);
    const right = left + widths[c];
    if (left - ROWNUM_W < el.scrollLeft) el.scrollLeft = left - ROWNUM_W;
    else if (right > el.scrollLeft + el.clientWidth) el.scrollLeft = Math.min(left - ROWNUM_W, right - el.clientWidth);
  }

  // ---------- editing ----------

  function canEditCell(vr: number, c: number) {
    const r = view[vr];
    return editable && r !== undefined && edit!.isEditableCol(c) && edit!.rowState(r) !== 'deleted';
  }

  function beginEdit(vr: number, c: number, initial?: string) {
    if (!canEditCell(vr, c)) {
      if (edit && canEdit && !edit.isEditableCol(c)) onStatus?.(`Column "${columns[c]}" is computed and cannot be edited`);
      return false;
    }
    const v = val(view[vr], c);
    const cur = v === null || v === undefined ? '' : String(v);
    if (edit!.enumOf(c)) { setEditing({ r: vr, c, text: cur, typed: initial }); return true; }
    // A one-line box would drop the line breaks (and Save would write that): use the large editor.
    if (initial === undefined && /[\r\n]/.test(cur)) { openLarge(vr, c, cur); return true; }
    setEditing({ r: vr, c, text: initial ?? cur, changed: initial !== undefined });
    return true;
  }

  /** The large editor for values with several lines. */
  function openLarge(vr: number, c: number, text: string, caret?: number) {
    const v = val(view[vr], c);
    setEditing(null);
    setLarge({ row: view[vr], c, original: v === null || v === undefined ? '' : String(v), text, caret });
  }

  /** pick: the value chosen in an enum list (v undefined: none). Otherwise the typed text; only opening a cell changes nothing (NULL stays NULL). */
  function commitEdit(move?: [number, number], pick?: { v: string | null | undefined }) {
    if (!editing) return;
    if (pick) { if (pick.v !== undefined) edit!.setCell(view[editing.r], editing.c, pick.v); }
    else if (editing.changed) edit!.setCell(view[editing.r], editing.c, editing.text);
    const next = move ? {
      r: Math.max(0, Math.min(view.length - 1, editing.r + move[0])),
      c: Math.max(0, Math.min(columns.length - 1, editing.c + move[1])),
    } : { r: editing.r, c: editing.c };
    setEditing(null);
    setFocus(next);
    setAnchor(next);
    scrollRef.current?.focus();
    ensureVisible(next.r, next.c);
  }

  function setNull() {
    if (!sel || !editable) return;
    let n = 0;
    for (let vr = sel.r1; vr <= sel.r2; vr++) {
      for (let c = sel.c1; c <= sel.c2; c++) {
        if (canEditCell(vr, c)) { edit!.setCell(view[vr], c, null); n++; }
      }
    }
    onStatus?.(n ? `Set ${n} cell(s) to NULL` : 'Selected cells are not editable');
  }

  /**
   * Ctrl+V on selected cells (like Excel), without opening a cell first. One value: into every selected cell.
   * A block (tabs / lines, e.g. from Excel or this grid): from the top-left selected cell, across and down.
   * Only marks the cells as changed; nothing is written until Save. "NULL" pastes NULL.
   * Text with several lines stays in one cell when it came from one cell; otherwise it asks.
   */
  async function pasteCells() {
    if (!edit) { onStatus?.('This result cannot be edited, so nothing was pasted (it must come from one table with a primary key).'); return; }
    if (!canEdit) { onStatus?.('Read-only: turn on "Writes allowed" to paste into cells.'); return; }
    if (!sel || !view.length) { onStatus?.('Select a cell first, then Ctrl+V'); return; }
    let text: string;
    try { text = await unwrap(api.readText()); } catch { onStatus?.('Could not read the clipboard'); return; }
    const block = textToCells(text);
    const single = sel.r1 === sel.r2 && sel.c1 === sel.c2;
    if (lastCellCopied !== null && sameText(text, lastCellCopied)) { applyPaste([[text]]); return; }
    // Lines of prose / SQL on one cell: one value, or one per row? A list of plain values (ids) goes down the rows.
    // Tab-indented text is not a table either: a copied block has the same number of cells in every row.
    const table = block.every((r) => r.length === block[0].length) && (block[0].length > 1 || !!pastedList(text));
    if (single && block.length > 1 && !table) { setPasteAsk({ text, lines: block.length }); return; }
    applyPaste(block);
  }

  function applyPaste(block: string[][]) {
    if (!edit || !sel) return;
    let done = 0, skipped = 0;
    const refused = new Set<number>();
    /** An enum column takes only its own values. */
    const put = (vr: number, c: number, s: string) => {
      if (!canEditCell(vr, c)) { skipped++; return; }
      const list = s === 'NULL' ? undefined : edit.enumOf(c)?.values;
      const v = s === 'NULL' ? null : list ? enumMatch(list, s) : s;
      if (v === undefined) { refused.add(c); return; }
      edit.setCell(view[vr], c, v);
      done++;
    };
    if (block.length === 1 && block[0].length === 1) {
      for (let vr = sel.r1; vr <= sel.r2; vr++) for (let c = sel.c1; c <= sel.c2; c++) {
        put(vr, c, block[0][0]);
      }
    } else {
      block.forEach((cells, i) => cells.forEach((v, j) => {
        const vr = sel.r1 + i, c = sel.c1 + j;
        if (vr >= view.length || c >= columns.length) { skipped++; return; }
        put(vr, c, v);
      }));
      const last = { r: Math.min(view.length - 1, sel.r1 + block.length - 1), c: Math.min(columns.length - 1, sel.c1 + Math.max(...block.map((b) => b.length)) - 1) };
      setAnchor({ r: sel.r1, c: sel.c1 });
      setFocus(last);
    }
    onStatus?.(`Pasted into ${done} cell${done === 1 ? '' : 's'}${skipped ? ` (${skipped} skipped: not editable or outside the grid)` : ''}.` +
      [...refused].map((c) => ` ${columns[c]} was left as it is where the value is not allowed (${shortList(edit.enumOf(c)?.values ?? [])}).`).join('') +
      (done ? ' Click Save to write the changes.' : ''));
  }

  function deleteRows() {
    const rs = selectedRows();
    if (!rs.length) { onStatus?.('Select a row first'); return; }
    edit!.toggleDelete(rs);
  }

  function duplicate() {
    const rs = selectedRows();
    if (!rs.length) { onStatus?.('Select the row(s) to duplicate first'); return; }
    // Below the last selected row (as shown on screen).
    const k = rs.length;
    focusRow.current = edit!.duplicateRows(rs, rs[rs.length - 1]);
    onStatus?.(`Duplicated ${k} row(s) as new rows right below (primary key left empty). Edit them, then Save.`);
  }

  /** INSERT / UPDATE / DELETE for the selected rows (or all shown rows), shown for copying. Runs nothing. */
  async function generateSql(kind: SqlKind) {
    if (!edit || !onPreviewSql) return;
    const picked = selectedRows();
    const rs = picked.length ? picked : view;
    if (!rs.length) { onStatus?.('No rows'); return; }
    if (rs.length > 5000 && !window.confirm(`Generate ${kind.toUpperCase()} statements for ${rs.length.toLocaleString()} rows?`)) return;
    const title = (n: number) => `${kind.toUpperCase()} for ${n} row(s)${picked.length ? '' : ' (all shown rows)'}`;
    if (kind === 'insert') { setInserting({ title: title(rs.length), changes: edit.sqlFor(kind, rs) }); return; }
    try {
      const lines = await onPreviewSql(edit.sqlFor(kind, rs));
      if (!lines.length) { onStatus?.('New (unsaved) rows have no key yet: only INSERT works for them'); return; }
      setGenerated({ title: title(lines.length), sql: lines.join('\n') });
    } catch (e) {
      onStatus?.('Could not generate SQL: ' + errorText(e));
    }
  }

  function addRow() {
    // Right below the selected row; at the end when nothing is selected.
    const at = focus ? view[focus.r] : undefined;
    focusRow.current = edit!.addRow(at);
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if ((e.target as HTMLElement).tagName === 'INPUT') return;
    const ctrl = e.ctrlKey || e.metaKey;
    if (ctrl && e.key.toLowerCase() === 'c') { e.preventDefault(); copy(e.shiftKey); return; }
    if (ctrl && e.key.toLowerCase() === 'v' && !e.shiftKey) { e.preventDefault(); pasteCells(); return; }
    if (ctrl && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      if (view.length && columns.length) { setAnchor({ r: 0, c: 0 }); setFocus({ r: view.length - 1, c: columns.length - 1 }); }
      return;
    }
    if (editable && focus && (e.key === 'F2' || e.key === 'Enter')) { e.preventDefault(); beginEdit(focus.r, focus.c); return; }
    if (editable && focus && (e.key === 'Delete' || (isMac && e.key === 'Backspace')) && !ctrl) { e.preventDefault(); setNull(); return; }
    if (editable && focus && !ctrl && !e.altKey && e.key.length === 1) {
      if (beginEdit(focus.r, focus.c, e.key)) e.preventDefault(); // start typing replaces the value
      return;
    }
    const page = Math.max(1, Math.floor(((scrollRef.current?.clientHeight ?? 400) - 2 * ROW_H) / ROW_H) - 1);
    const lastR = view.length - 1;
    const lastC = columns.length - 1;
    const cur = focus ?? { r: 0, c: 0 };
    const targets: Record<string, () => Cell> = {
      ArrowUp: () => ({ r: cur.r - 1, c: cur.c }),
      ArrowDown: () => ({ r: cur.r + 1, c: cur.c }),
      ArrowLeft: () => ({ r: cur.r, c: cur.c - 1 }),
      ArrowRight: () => ({ r: cur.r, c: cur.c + 1 }),
      PageUp: () => ({ r: cur.r - page, c: cur.c }),
      PageDown: () => ({ r: cur.r + page, c: cur.c }),
      Home: () => (ctrl ? { r: 0, c: 0 } : { r: cur.r, c: 0 }), // Home: first column, Ctrl+Home: first cell
      End: () => (ctrl ? { r: lastR, c: lastC } : { r: cur.r, c: lastC }), // End: last column, Ctrl+End: last cell
    };
    const t = targets[e.key];
    if (!t || !view.length || !columns.length) return;
    e.preventDefault();
    const raw = focus ? t() : { r: 0, c: 0 }; // first key press selects the first cell
    const next = { r: Math.max(0, Math.min(lastR, raw.r)), c: Math.max(0, Math.min(lastC, raw.c)) };
    setFocus(next);
    if (!e.shiftKey) setAnchor(next);
    ensureVisible(next.r, next.c);
    if (next.r === lastR && hasMore && !loadingMore) onLoadMore?.(); // reached the end of a limited result
  }

  async function doExport(format: 'csv' | 'xlsx') {
    try {
      const data = view.map((r) => columns.map((_, c) => val(r, c)));
      const file = await unwrap(api.exportResult(format, columns, data, exportName));
      if (file) onStatus?.(`Exported ${data.length} rows to ${file}`);
    } catch (e) {
      onStatus?.('Export failed: ' + errorText(e));
    }
  }

  const filtered = view.length !== rows.length;
  // Pivot input: the shown rows as values; rebuilt only when the rows / filters change, not on every redraw.
  const pivotData = useMemo(() => (pivotOpen ? view.filter((r) => r < rows.length).map((r) => columns.map((_, c) => val(r, c))) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pivotOpen, view, columns, getCell, edit, rows.length]);

  // Totals bar: Count / Sum / Avg / Min / Max of the selected cells (like Excel's status bar).
  const totals = useMemo(() => {
    if (!sel) return null;
    const cells = (sel.r2 - sel.r1 + 1) * (sel.c2 - sel.c1 + 1);
    if (cells < 2 || cells > 2_000_000) return cells > 2_000_000 ? { cells, nums: 0, sum: 0, min: 0, max: 0, dec: 0, minDec: 0, maxDec: 0 } : null;
    let nums = 0, sum = 0, min = Infinity, max = -Infinity, dec = 0, minDec = 0, maxDec = 0;
    for (let r = sel.r1; r <= sel.r2; r++) {
      for (let c = sel.c1; c <= sel.c2; c++) {
        const x = numberOf(val(view[r], c));
        if (!x) continue;
        nums++; sum += x.n; dec = Math.max(dec, x.dec);
        if (x.n < min) { min = x.n; minDec = x.dec; }
        if (x.n > max) { max = x.n; maxDec = x.dec; }
      }
    }
    return { cells, nums, sum, min, max, dec, minDec, maxDec };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel?.r1, sel?.r2, sel?.c1, sel?.c2, view, getCell, edit]);
  const fmtNum = (n: number, dec: number) => n.toLocaleString(undefined, { minimumFractionDigits: Math.min(dec, 6), maximumFractionDigits: Math.max(Math.min(dec, 6), 0) });
  /** Copy from a menu item (no button that could show a tick): the status bar says whether it worked. */
  const menuCopy = async (text: string, done: string) => {
    setMenu(null);
    try { await copyText(text); onStatus?.(done); return true; } catch (e) { onStatus?.('Not copied: ' + errorText(e)); return false; }
  };

  return (
    <div className={'grid-wrap' + (pivotOpen ? ' pivoting' : '')}>
      <div className="grid-toolbar">
        <input className="grid-quick" placeholder="Filter all columns…" value={quick} onChange={(e) => setQuick(e.target.value)} />
        <span className="muted">{filtered ? `${view.length.toLocaleString()} of ${rows.length.toLocaleString()} rows` : `${rows.length.toLocaleString()} rows`}</span>
        {hasMore && (
          <span className="limit-more">
            <span className="muted small">(limit)</span>
            <button className="link" disabled={loadingMore} onClick={() => onLoadMore?.()} title="Load the next page of rows">↓ {pageSize ? pageSize.toLocaleString() + ' more' : 'more'}</button>
            {onLoadAll && <button className="link" disabled={loadingMore} onClick={() => onLoadAll()} title="Load every remaining row of this result">All rows</button>}
          </span>
        )}
        {onPin && (
          <button className={'pin-btn' + (pinned ? ' pinned' : '')} onClick={onPin} aria-pressed={!!pinned}
            title={pinned ? 'Unpin: close its tab' : 'Pin this result: it stays in its own tab when you run the next query'}>
            <Icon name={pinned ? 'pinned' : 'pin'} /><span>{pinned ? 'Pinned' : 'Pin'}</span>
          </button>
        )}
        {valueFilters.map((f, i) => (
          <span key={i} className={'value-chip' + (f.neg ? ' neg' : '')} title="Right-click a cell to add more">
            {f.values && f.values.length > 1
              ? <>{columns[f.c]} in ({f.values.length} values)</>
              : <>{columns[f.c]} {f.neg ? (f.value === null ? 'is not NULL' : '≠') : (f.value === null ? 'is NULL' : '=')} {f.value === null ? '' : f.value.length > 24 ? f.value.slice(0, 24) + '…' : f.value}</>}
            <button title="Remove this filter" onClick={() => setValueFilters((v) => v.filter((_, j) => j !== i))}>×</button>
          </span>
        ))}
        {(filtered || sort) && (
          <button className="link" onClick={() => { setFilters(columns.map(() => '')); setQuick(''); setSort(null); setValueFilters([]); setDrill(null); }}>Clear filters/sort</button>
        )}
        {editable && (
          <>
            <span className="sep" />
            <button onClick={addRow} title="Add a new row">+ Row</button>
            <button onClick={deleteRows} title="Mark the selected rows for deletion (click again to undo)">− Delete row</button>
            <button onClick={setNull} title="Set the selected cells to NULL (Delete key)">Set NULL</button>
            <button onClick={duplicate} title="Copy the selected rows as new rows (primary key left empty), then edit and Save">⧉ Duplicate</button>
          </>
        )}
        {edit && onPreviewSql && (
          <select className="gen-sql" value="" title="Generate INSERT / UPDATE / DELETE statements for the selected rows (all shown rows if none are selected). Nothing is run."
            onChange={(e) => { const k = e.target.value as SqlKind; if (k) generateSql(k); }}>
            <option value="">Generate SQL…</option>
            <option value="insert">INSERT statements</option>
            <option value="update">UPDATE statements</option>
            <option value="delete">DELETE statements</option>
          </select>
        )}
        {pivot && <button className={pivotOpen ? 'active' : ''} onClick={() => { if (!pivotOpen && drill) { setValueFilters([]); setDrill(null); } setPivotOpen((v) => !v); }} title="Pivot (like Excel): count / sum by status, type… of the rows shown">⊞ Pivot</button>}
        <span className="spacer" />
        {editNote && (editable || editNote.startsWith('✎')
          ? <span className={'edit-note small' + (editable ? ' on' : '')} title={editNote}>{editNote}</span>
          : <span className="edit-note small" title={editNote}>{editNote.replace(/^Not editable: /, 'View only: ')}</span>)}
        <button onClick={() => doExport('csv')}>Export CSV</button>
        <button onClick={() => doExport('xlsx')}>Export Excel</button>
      </div>
      {pivotOpen && (
        <PivotPanel columns={columns} data={pivotData} limited={!!hasMore} loading={loadingMore}
          state={pivotState} onState={setPivotState}
          onDrill={(conds: DrillCondition[], desc: string) => {
            setValueFilters(conds.map((d) => ({ c: d.c, value: d.values.length === 1 ? d.values[0] : null, values: d.values, neg: false })));
            setDrill(desc);
            setPivotOpen(false);
            onStatus?.('Rows behind the pivot cell: ' + desc);
          }}
          onLoadAll={onLoadAll} sql={sql} dialect={dialect} onStatus={onStatus} onOpenSql={onOpenSql} onClose={() => setPivotOpen(false)} />
      )}
      {!pivotOpen && drill && (
        <div className="drill-bar">
          <span>Rows behind the pivot cell: <b>{drill}</b> · {view.length.toLocaleString()} row{view.length === 1 ? '' : 's'}</span>
          <span className="spacer" />
          <button className="primary" onClick={() => { setValueFilters([]); setDrill(null); setPivotOpen(true); }}>⊞ Back to pivot</button>
          <button onClick={() => { setValueFilters([]); setDrill(null); }}>Show all rows</button>
        </div>
      )}
      <div className="grid-scroll" ref={scrollRef} tabIndex={0} onKeyDown={onKeyDown}
        onScroll={(e) => {
          const el = e.target as HTMLDivElement;
          setScrollTop(el.scrollTop);
          // Near the bottom of a limited result: fetch the next page automatically.
          if (hasMore && !loadingMore && el.scrollTop > 0 && el.scrollTop + el.clientHeight >= el.scrollHeight - 3 * ROW_H) onLoadMore?.();
        }}>
        <div style={{ width: totalW, minWidth: '100%' }}>
          <div className="grid-head">
            <div className="grid-row">
              <div className="grid-cell rownum clickable" style={{ width: ROWNUM_W }} title="Select all"
                onClick={() => { if (view.length && columns.length) { setAnchor({ r: 0, c: 0 }); setFocus({ r: view.length - 1, c: columns.length - 1 }); scrollRef.current?.focus(); } }}>#</div>
              {columns.map((c, i) => (
                <div key={i} className={'grid-cell head' + (editable && !edit!.isEditableCol(i) ? ' computed' : '') + (colSelected(i) ? ' col-sel' : '')} style={{ width: widths[i] }} onClick={(e) => selectColumn(i, e.shiftKey)}
                  title={`${c}\nClick: select the column (Shift+Click: several), then Ctrl+C · Arrow: sort`}>
                  {jsonCols.includes(baseIndex(i)) && (
                    <button className={'json-cols' + (expanded.includes(baseIndex(i)) ? ' active' : '')}
                      title={expanded.includes(baseIndex(i)) ? 'Hide the JSON key columns' : 'Show each JSON key as its own column (filter, sort, copy, export)'}
                      onClick={(e) => { e.stopPropagation(); onToggleJson(baseIndex(i)); }}>{'{}'}</button>
                  )}
                  <span className="head-name">{c}</span>
                  <button className={'sort-btn' + (sort?.col === i ? ' on' : '')} onClick={(e) => { e.stopPropagation(); clickSort(i); }}
                    title={sort?.col !== i ? 'Sort ascending' : sort.dir === 1 ? 'Sort descending' : 'Remove sort'}>{sort?.col === i ? (sort.dir === 1 ? '▲' : '▼') : '⇅'}</button>
                  <span className="resizer" onMouseDown={(e) => startResize(e, i)} onClick={(e) => e.stopPropagation()} />
                </div>
              ))}
            </div>
            <div className="grid-row filters">
              <div className="grid-cell rownum" style={{ width: ROWNUM_W }} />
              {columns.map((_, i) => (
                <div key={i} className="grid-cell" style={{ width: widths[i] }}>
                  <input value={filters[i] ?? ''} placeholder="filter"
                    onChange={(e) => { const v = e.target.value; setFilters((f) => f.map((x, j) => (j === i ? v : x))); }} />
                </div>
              ))}
            </div>
          </div>
          <div style={{ height: view.length * ROW_H + (hasMore ? 2 * ROW_H : 0), position: 'relative' }}>
            {hasMore && (
              <div className="load-more-row" style={{ top: view.length * ROW_H }}><div className="load-more">
                <button onClick={() => onLoadMore?.()} disabled={loadingMore}>
                  {loadingMore ? 'Loading more rows…' : `↓ Load ${pageSize ? 'next ' + pageSize.toLocaleString() : 'more'} rows`}
                </button>
                <span className="muted small">&nbsp;Scroll to the bottom to load automatically. Sort and filters apply to the rows loaded so far.</span>
              </div></div>
            )}
            {view.slice(first, last).map((rowIdx, k) => {
              const r = first + k;
              const state = edit?.rowState(rowIdx);
              return (
                <div key={r} className={'grid-row' + (r % 2 ? ' odd' : '') + (state ? ' ' + state : '')} style={{ position: 'absolute', top: r * ROW_H, height: ROW_H }}>
                  <div className="grid-cell rownum clickable" style={{ width: ROWNUM_W }} title="Click: select the row · Shift+Click / drag: several rows · then Ctrl+C"
                    onMouseDown={(e) => {
                      if (e.button !== 0 || !columns.length) return;
                      e.preventDefault();
                      scrollRef.current?.focus();
                      const lastC = columns.length - 1;
                      if (e.shiftKey && anchor) setAnchor({ r: anchor.r, c: 0 }); else setAnchor({ r, c: 0 });
                      setFocus({ r, c: lastC });
                      rowDrag.current = true;
                      const up = () => { rowDrag.current = false; window.removeEventListener('mouseup', up); };
                      window.addEventListener('mouseup', up);
                    }}
                    onMouseEnter={() => { if (rowDrag.current) setFocus({ r, c: columns.length - 1 }); }}
                  >{state === 'inserted' ? '+' : r + 1}</div>
                  {columns.map((_, c) => {
                    if (editing && editing.r === r && editing.c === c && edit?.enumOf(c)) {
                      const e = edit.enumOf(c)!, now = val(rowIdx, c);
                      return (
                        <div key={c} className="grid-cell editing" style={{ width: widths[c] }}>
                          <EnumEditor values={e.values} nullable={e.nullable} value={now === null || now === undefined ? null : String(now)} typed={editing.typed}
                            onDone={(v, move) => commitEdit(move, { v })}
                            onRefused={(t) => onStatus?.(`Not changed: ${columns[c]} cannot be '${t}'. Allowed: ${shortList(e.values)}`)} />
                        </div>
                      );
                    }
                    if (editing && editing.r === r && editing.c === c) {
                      return (
                        <div key={c} className="grid-cell editing" style={{ width: widths[c] }}>
                          <input autoFocus value={editing.text}
                            onChange={(e) => setEditing({ ...editing, text: e.target.value, changed: true })}
                            onBlur={() => commitEdit()}
                            onPaste={(e) => {
                              // This box has one line: text with line breaks goes to the large editor, unchanged.
                              const pasted = e.clipboardData.getData('text/plain').replace(/\r?\n$/, '');
                              if (!/[\r\n]/.test(pasted)) return;
                              e.preventDefault();
                              const el = e.currentTarget;
                              const a = el.selectionStart ?? el.value.length, b = el.selectionEnd ?? a;
                              openLarge(r, c, el.value.slice(0, a) + pasted + el.value.slice(b), a + pasted.length);
                            }}
                            onKeyDown={(e) => {
                              e.stopPropagation();
                              if (e.key === 'Enter' && (e.altKey || e.shiftKey)) { // a new line, like Alt+Enter in Excel
                                e.preventDefault();
                                const at = e.currentTarget.selectionStart ?? editing.text.length;
                                openLarge(r, c, editing.text.slice(0, at) + '\n' + editing.text.slice(at), at + 1);
                              } else if (e.key === 'Enter') { e.preventDefault(); commitEdit([1, 0]); }
                              else if (e.key === 'Tab') { e.preventDefault(); commitEdit([0, e.shiftKey ? -1 : 1]); }
                              else if (e.key === 'Escape') { e.preventDefault(); setEditing(null); scrollRef.current?.focus(); }
                            }} />
                        </div>
                      );
                    }
                    const v = val(rowIdx, c);
                    const text = display(v);
                    const problem = edit?.problemAt(rowIdx, c);
                    return (
                      <div key={c}
                        className={'grid-cell' + (v === null ? ' null' : '') + (typeof v === 'number' ? ' num' : '') +
                          (edit?.isDirty(rowIdx, c) ? ' dirty' : '') + (problem ? ' problem' : '') + (isSel(r, c) ? ' sel' : '') +
                          (focus && focus.r === r && focus.c === c ? ' focus' : '')}
                        style={{ width: widths[c] }}
                        title={problem ? '⚠ ' + problem : text.length > 40 ? text.slice(0, 500) : undefined}
                        onMouseDown={(e) => {
                          if (e.button !== 0) return;
                          scrollRef.current?.focus();
                          dragging.current = true;
                          const cell = { r, c };
                          setFocus(cell);
                          if (!e.shiftKey || !anchor) setAnchor(cell);
                          const up = () => { dragging.current = false; window.removeEventListener('mouseup', up); };
                          window.addEventListener('mouseup', up);
                        }}
                        onMouseEnter={() => { if (dragging.current) setFocus({ r, c }); }}
                        onDoubleClick={() => { if (onCellDoubleClick?.(rowIdx, c)) return; if (!beginEdit(r, c)) setViewer({ col: columns[c], value: text }); }}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          if (!isSel(r, c)) { setAnchor({ r, c }); setFocus({ r, c }); }
                          setMenu({ x: e.clientX, y: e.clientY, r, c });
                        }}
                      >{text.length > 300 ? text.slice(0, 300) + '…' : text}</div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      </div>
      {menu && (() => {
        const v = val(view[menu.r], menu.c);
        const isNull = v === null || v === undefined;
        const shown = isNull ? 'NULL' : display(v);
        const short = shown.length > 30 ? shown.slice(0, 30) + '…' : shown;
        const col = columns[menu.c];
        const plainCol = /^[A-Za-z_][\w$]*$/.test(col) ? col : '`' + col.replace(/`/g, '``') + '`';
        // Numbers from number columns without quotes; everything else quoted (also safe for VARCHAR ids like '2705820').
        const literal = isNull ? null : typeof v === 'number' || typeof v === 'bigint' ? String(v) : "'" + shown.replace(/'/g, "''") + "'";
        const cond = isNull ? `${plainCol} IS NULL` : `${plainCol} = ${literal}`;
        const add = (neg: boolean) => { setValueFilters((f) => [...f, { c: menu.c, value: isNull ? null : shown, neg }]); setMenu(null); };
        const item = (label: React.ReactNode, act: () => void, title?: string) => (
          <button className="ctx-item" title={title} onMouseDown={(e) => e.preventDefault()} onClick={act}>{label}</button>
        );
        return (
          <div className="ctx-backdrop" onMouseDown={() => setMenu(null)} onContextMenu={(e) => { e.preventDefault(); setMenu(null); }}>
            <div className="ctx-menu" style={{ left: Math.min(menu.x, window.innerWidth - 300), top: Math.min(menu.y, window.innerHeight - 220) }} onMouseDown={(e) => e.stopPropagation()}>
              {item(<>Filter: <b>{col}</b> {isNull ? 'is NULL' : '='} <code>{isNull ? '' : short}</code></>, () => add(false), 'Show only rows with this value')}
              {item(<>Exclude: <b>{col}</b> {isNull ? 'is not NULL' : '≠'} <code>{isNull ? '' : short}</code></>, () => add(true), 'Hide rows with this value')}
              <div className="ctx-sep" />
              {item('Copy value', async () => { if (await menuCopy(isNull ? '' : shown, 'Value copied')) lastCellCopied = isNull ? null : shown; })}
              {canEditCell(menu.r, menu.c) && !edit!.enumOf(menu.c) && item('Edit in a larger box…', () => { const m = menu; setMenu(null); openLarge(m.r, m.c, isNull ? '' : shown); }, 'For long text and text with several lines (e.g. a stored query)')}
              {item(<>Copy as condition <code>{cond.length > 34 ? cond.slice(0, 34) + '…' : cond}</code></>, () => { menuCopy(cond, 'Copied: ' + cond); }, 'For a WHERE clause')}
              {sel && (sel.r1 !== sel.r2 || sel.c1 !== sel.c2) && item('Copy selected cells (Ctrl+C)', () => { setMenu(null); copy(false); })}
              {valueFilters.length > 0 && <><div className="ctx-sep" />{item('Remove value filters', () => { setValueFilters([]); setMenu(null); })}</>}
            </div>
          </div>
        );
      })()}
      {totals && (
        <div className="grid-totals" title="Click a number to copy it">
          <span>Count <b>{totals.cells.toLocaleString()}</b></span>
          {totals.nums > 0 && (() => {
            const avgDec = Math.max(totals.dec, 2);
            const items: [string, number, number][] = [['Sum', totals.sum, totals.dec], ['Avg', totals.sum / totals.nums, avgDec], ['Min', totals.min, totals.minDec], ['Max', totals.max, totals.maxDec]];
            return <>
              {totals.nums !== totals.cells && <span>Numbers <b>{totals.nums.toLocaleString()}</b></span>}
              {items.map(([label, n, dec]) => {
                const plain = n.toFixed(Math.min(dec, 6));
                return <CopyButton key={label} className="total" copy={plain} title={`Copy ${plain}`}>{label} <b>{fmtNum(n, dec)}</b></CopyButton>;
              })}
            </>;
          })()}
          {totals.cells > 2_000_000 && <span className="muted">too many cells to add up</span>}
        </div>
      )}
      {inserting && onPreviewSql && (
        <InsertDialog title={inserting.title} changes={inserting.changes} mssql={dialect === 'mssql'} makeSql={onPreviewSql} onOpenSql={onOpenSql}
          onClose={() => { setInserting(null); scrollRef.current?.focus(); }} />
      )}
      {generated && (
        <div className="modal-backdrop" onMouseDown={() => setGenerated(null)}>
          <div className="modal wide" onMouseDown={(e) => e.stopPropagation()}>
            <h3>{generated.title}</h3>
            <textarea className="value-viewer sql-gen" readOnly value={generated.sql} />
            <div className="modal-actions">
              <span className="muted small">Nothing was run. Review before using it.</span>
              <span className="spacer" />
              <CopyButton copy={generated.sql} />
              {onOpenSql && <button onClick={() => { onOpenSql(generated.sql); setGenerated(null); }}>Open in new tab</button>}
              <button className="primary" onClick={() => setGenerated(null)}>Close</button>
            </div>
          </div>
        </div>
      )}
      {large && (
        <LargeEditor col={columns[large.c]} text={large.text} caret={large.caret}
          onCancel={() => { setLarge(null); scrollRef.current?.focus(); }}
          onOk={(text) => {
            const next = keepLineEnds(large.original, text);
            if (next !== large.original) edit?.setCell(large.row, large.c, next);
            setLarge(null);
            scrollRef.current?.focus();
          }} />
      )}
      {pasteAsk && (
        <div className="modal-backdrop" onMouseDown={() => setPasteAsk(null)}>
          <div className="modal paste-ask" onMouseDown={(e) => e.stopPropagation()}
            onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') { setPasteAsk(null); scrollRef.current?.focus(); } }}>
            <h3>Paste {pasteAsk.lines} lines</h3>
            <p>Is this one value with several lines, or one value per row?</p>
            <div className="modal-actions">
              <span className="spacer" />
              <button onClick={() => { setPasteAsk(null); scrollRef.current?.focus(); }}>Cancel</button>
              <button onClick={() => { applyPaste(textToCells(pasteAsk.text)); setPasteAsk(null); scrollRef.current?.focus(); }}
                title="Line 1 in the selected row, line 2 in the row below, and so on">One line per row</button>
              <button autoFocus className="primary" onClick={() => { applyPaste([[pasteAsk.text.replace(/\r?\n$/, '')]]); setPasteAsk(null); scrollRef.current?.focus(); }}
                title="The whole text goes into the selected cell, line breaks kept">All in this cell</button>
            </div>
          </div>
        </div>
      )}
      {viewer && <ValueViewer col={viewer.col} value={viewer.value} onClose={() => setViewer(null)} />}
    </div>
  );
}

/** Editor for values with several lines: what you see is what is saved, line breaks included. */
function LargeEditor({ col, text, caret, onOk, onCancel }: { col: string; text: string; caret?: number; onOk(text: string): void; onCancel(): void }) {
  const [value, setValue] = useState(text);
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    const at = caret === undefined ? 0 : text.slice(0, caret).replace(/\r\n/g, '\n').length;
    el.setSelectionRange(at, at);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const lines = value.split('\n').length;
  return (
    <div className="modal-backdrop">
      <div className="modal wide large-editor"
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape') { e.preventDefault(); onCancel(); }
          if (e.key === 'Enter' && mod(e)) { e.preventDefault(); onOk(value); }
        }}>
        <h3>✎ {col}</h3>
        <textarea ref={ref} className="value-viewer" wrap="off" spellCheck={false} value={value} onChange={(e) => setValue(e.target.value)} />
        <div className="modal-actions">
          <span className="muted small">{lines} line{lines === 1 ? '' : 's'} · Ctrl+Enter: OK · Esc: cancel. Nothing is written until you click Save.</span>
          <span className="spacer" />
          <button onClick={onCancel}>Cancel</button>
          <button className="primary" onClick={() => onOk(value)}>OK</button>
        </div>
      </div>
    </div>
  );
}

/** Full cell value. JSON is shown formatted (values kept exactly as stored), with a switch back to the raw text. */
function ValueViewer({ col, value, onClose }: { col: string; value: string; onClose(): void }) {
  const isJson = useMemo(() => looksLikeJson(value), [value]);
  const [pretty, setPretty] = useState(true);
  const err = useMemo(() => (isJson ? jsonError(value.trim()) : null), [isJson, value]);
  const shown = isJson && pretty ? prettyJson(value) : value;
  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="modal wide" onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}>
        <h3>{col}{isJson && <span className="muted small"> · JSON</span>}</h3>
        <textarea className="value-viewer" readOnly value={shown} autoFocus wrap={isJson && pretty ? 'off' : 'soft'} />
        {err && <div className="muted small json-error">⚠ Not valid JSON: {err}</div>}
        <div className="modal-actions">
          {isJson && (
            <span className="seg">
              <button className={pretty ? 'active' : ''} onClick={() => setPretty(true)} title="Indented, one value per line">Formatted</button>
              <button className={!pretty ? 'active' : ''} onClick={() => setPretty(false)} title="Exactly as stored in the database">As stored</button>
            </span>
          )}
          <span className="spacer" />
          <CopyButton copy={shown} />
          <button className="primary" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}
