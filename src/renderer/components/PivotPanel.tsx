// Pivot of the loaded result rows, like an Excel pivot table: Filters, several Rows (with sub-totals), Columns and
// Values. The setup is kept by the grid (so "Rows view" and back, or running the query again, keeps it).
// Double-click a number to see the rows behind it.

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  applyPivotFilters, distinctValues, numericColumns, pivot, pivotSql, valueLabel,
  type Agg, type PivotFilter, type PivotSpec, type PivotValue,
} from '../../shared/pivot';
import { copyText } from '../clipboard';
import { CopyButton } from './CopyButton';
import { ResultsGrid } from './ResultsGrid';

export interface PivotState { spec: PivotSpec | null; filters: PivotFilter[] }

/** The rows behind a pivot cell: exact values per column (index into the result columns). */
export interface DrillCondition { c: number; values: (string | null)[] }

interface Props {
  columns: string[];
  /** The rows shown in the grid (after its filters), as values. */
  data: unknown[][];
  state: PivotState;
  onState(s: PivotState): void;
  /** Show the rows behind a cell in the rows view. */
  onDrill(conds: DrillCondition[], description: string): void;
  /** The result was cut by the row limit (more rows exist in the database). */
  limited: boolean;
  loading?: boolean;
  onLoadAll?(): void;
  sql?: string;
  dialect?: 'mysql' | 'mssql';
  onStatus?(m: string): void;
  onOpenSql?(sql: string): void;
  onClose(): void;
}

const AGGS: [Agg, string][] = [['count', 'Count'], ['sum', 'Sum'], ['avg', 'Average'], ['min', 'Min'], ['max', 'Max']];
const showV = (v: string | null) => (v === null ? 'NULL' : v);

export function PivotPanel({ columns, data, state, onState, onDrill, limited, loading, onLoadAll, sql, dialect, onStatus, onOpenSql, onClose }: Props) {
  // Joins often return the same name twice (id, status…): show them as "id" and "id (2)" so they can be told apart.
  const labels = useMemo(() => {
    const seen = new Map<string, number>();
    return columns.map((c) => { const n = (seen.get(c) ?? 0) + 1; seen.set(c, n); return n > 1 ? `${c} (${n})` : c; });
  }, [columns]);
  const dupNames = useMemo(() => [...new Set(columns.filter((c, i) => columns.indexOf(c) !== i))], [columns]);
  const numeric = useMemo(() => numericColumns(columns, data), [columns, data]);
  const defaultSpec = useMemo((): PivotSpec => {
    // First Rows field: a column with few distinct values (status, state, type…).
    let best = 0, bestN = Infinity;
    columns.forEach((_, c) => {
      const n = new Set(data.slice(0, 2000).map((r) => String(r[c]))).size;
      if (n > 1 && n < bestN) { best = c; bestN = n; }
    });
    return { rows: [best], cols: [], values: [{ agg: 'count', field: 0 }] };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [columns]);
  const spec = state.spec ?? defaultSpec;
  const filters = state.filters;
  const setSpec = (f: (s: PivotSpec) => PivotSpec) => onState({ spec: f(spec), filters });
  const setFilters = (f: PivotFilter[]) => onState({ spec, filters: f });

  const filtered = useMemo(() => applyPivotFilters(data, filters), [data, filters]);
  const result = useMemo(() => pivot(labels, filtered, spec), [labels, filtered, spec]);
  const used = new Set([...spec.rows, ...spec.cols]);

  const addSelect = (label: string, onPick: (c: number) => void, only?: number[], exclude?: Set<number>) => (
    <select className="pivot-add" value="" onChange={(e) => { if (e.target.value !== '') onPick(Number(e.target.value)); }}>
      <option value="">{label}</option>
      {(only ?? columns.map((_, i) => i)).filter((i) => !(exclude ?? (only ? new Set() : used)).has(i)).map((i) => <option key={i} value={i}>{labels[i]}</option>)}
    </select>
  );
  const chip = (text: string, onRemove: () => void, extra?: React.ReactNode, key?: string | number) => (
    <span key={key ?? text} className="pivot-chip">{extra ?? text}<button title="Remove" onClick={onRemove}>×</button></span>
  );
  const setValue = (i: number, v: Partial<PivotValue>) => setSpec((s) => ({ ...s, values: s.values.map((x, j) => (j === i ? { ...x, ...v } : x)) }));
  const fieldFor = (agg: Agg, current: number) => (agg === 'count' ? current : numeric.includes(current) ? current : numeric[0] ?? current);
  const [openFilter, setOpenFilter] = useState<number | null>(null);

  const asSql = () => pivotSql(sql!, columns, spec, spec.cols.length ? result.colValues : [], dialect ?? 'mysql');
  const sqlTitle = 'The same pivot as a GROUP BY query, to run on the whole table';

  /** Double-click on a pivot cell: the rows behind it (its row-field and column-field values, plus the filters). */
  function drill(row: number, col: number): boolean {
    const rk = result.rowKeys[row];
    const ck = result.colKeys[col];
    if (!rk) return false;
    const cell: DrillCondition[] = [
      ...rk.map((v, i) => ({ c: spec.rows[i], values: [v] })),
      ...(ck ? ck.map((v, i) => ({ c: spec.cols[i], values: [v] })) : []),
    ];
    // Filters on fields the cell already fixes add nothing (status = COMPLETED already implies "status in (…)").
    const conds = [...cell, ...filters.filter((f) => f.values.length && !cell.some((d) => d.c === f.field)).map((f) => ({ c: f.field, values: f.values }))];
    const desc = conds.map((d) => (d.values.length === 1 ? `${labels[d.c]} = ${showV(d.values[0])}` : `${labels[d.c]} in (${d.values.map(showV).join(', ')})`)).join(', ');
    onDrill(conds, desc || 'all rows');
    return true;
  }

  return (
    <div className="pivot-panel">
      <div className="pivot-config">
        <div className="pivot-line">
          <span className="pivot-label">Filters</span>
          {filters.map((f, i) => chip('', () => setFilters(filters.filter((_, j) => j !== i)), (
            <span className="pivot-filter-anchor">
              <button className="link" onClick={() => setOpenFilter(openFilter === i ? null : i)} title="Choose which values to include">
                {labels[f.field]}: {f.values.length === 0 ? 'all' : f.values.length <= 2 ? f.values.map(showV).join(', ') : `${f.values.length} values`} ▾
              </button>
              {openFilter === i && (
                <FilterChecklist values={distinctValues(applyPivotFilters(data, filters.filter((_, j) => j !== i)), f.field)} selected={f.values}
                  onChange={(vals) => setFilters(filters.map((x, j) => (j === i ? { ...x, values: vals } : x)))} onClose={() => setOpenFilter(null)} />
              )}
            </span>
          ), 'f' + i))}
          {addSelect('+ add filter', (c) => { setFilters([...filters, { field: c, values: [] }]); setOpenFilter(filters.length); }, undefined, new Set(filters.map((f) => f.field)))}
          <span className="spacer" />
          {sql && (onOpenSql
            ? <button title={sqlTitle} onClick={() => onOpenSql(asSql())}>Open as SQL</button>
            : <CopyButton title={sqlTitle} copy={() => copyText(asSql())}>Copy as SQL</CopyButton>)}
          <button onClick={onClose} title="Back to the rows (the pivot setup is kept)">✕ Rows view</button>
        </div>
        <div className="pivot-line">
          <span className="pivot-label">Rows</span>
          {spec.rows.map((c, i) => chip(labels[c], () => setSpec((s) => ({ ...s, rows: s.rows.filter((_, j) => j !== i) })), undefined, 'r' + c))}
          {addSelect('+ add row field', (c) => setSpec((s) => ({ ...s, rows: [...s.rows, c] })))}
        </div>
        <div className="pivot-line">
          <span className="pivot-label">Columns</span>
          {spec.cols.map((c, i) => chip(labels[c], () => setSpec((s) => ({ ...s, cols: s.cols.filter((_, j) => j !== i) })), undefined, 'c' + c))}
          {addSelect(spec.cols.length ? '+ add column field' : '+ add column field (optional)', (c) => setSpec((s) => ({ ...s, cols: [...s.cols, c] })))}
        </div>
        <div className="pivot-line">
          <span className="pivot-label">Values</span>
          {spec.values.map((v, i) => chip(valueLabel(v, labels), () => setSpec((s) => ({ ...s, values: s.values.filter((_, j) => j !== i) })), (
            <>
              <select value={v.agg} onChange={(e) => { const agg = e.target.value as Agg; setValue(i, { agg, field: fieldFor(agg, v.field) }); }}>
                {AGGS.map(([a, l]) => <option key={a} value={a}>{l}</option>)}
              </select>
              {v.agg !== 'count' && (
                <select value={v.field} onChange={(e) => setValue(i, { field: Number(e.target.value) })}>
                  {(numeric.length ? numeric : columns.map((_, j) => j)).map((j) => <option key={j} value={j}>{labels[j]}</option>)}
                </select>
              )}
            </>
          ), 'v' + i))}
          {addSelect('+ add value', (c) => setSpec((s) => ({ ...s, values: [...s.values, { agg: numeric.includes(c) ? 'sum' : 'count', field: c }] })), numeric.length ? numeric : undefined)}
          {numeric.length === 0 && <span className="muted small">no number columns: Count only</span>}
        </div>
      </div>
      <div className={'pivot-note' + (limited ? ' warn' : '')}>
        Pivot of {filtered.length.toLocaleString()}{filtered.length !== data.length ? ` of ${data.length.toLocaleString()}` : ''} {limited ? 'loaded ' : ''}row{data.length === 1 ? '' : 's'}
        {spec.rows.length > 1 && ' · sub-totals after each group'} · double-click a number to see its rows
        {limited && <> · only the rows loaded so far (row limit). {onLoadAll && <button className="link" disabled={loading} onClick={onLoadAll}>{loading ? 'Loading…' : 'Load all rows'}</button>}{sql && ' or use Open as SQL for the whole table.'}</>}
        {result.truncatedColumns && ' · only the first 60 column combinations are shown'}
        {dupNames.length > 0 && <> · the result has columns with the same name ({dupNames.join(', ')}): for Open as SQL give them aliases in your query, e.g. <code>la.id AS loan_id</code></>}
      </div>
      <div className="pivot-grid">
        <ResultsGrid columns={result.columns} rows={result.rows} resetKey={result} exportName="pivot" onStatus={onStatus} pivot={false}
          onCellDoubleClick={drill} />
      </div>
    </div>
  );
}

/** Excel-like value checklist: search, tick values (with counts), All / None. Nothing ticked = no filter. */
function FilterChecklist({ values, selected, onChange, onClose }: {
  values: { value: string | null; count: number }[]; selected: (string | null)[]; onChange(v: (string | null)[]): void; onClose(): void;
}) {
  const [q, setQ] = useState('');
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node) && !(e.target as HTMLElement).closest?.('.pivot-filter-anchor')) onClose(); };
    window.addEventListener('mousedown', close, true);
    return () => window.removeEventListener('mousedown', close, true);
  }, [onClose]);
  const sel = new Set(selected);
  const shown = values.filter((v) => showV(v.value).toLowerCase().includes(q.toLowerCase()));
  const toggle = (v: string | null) => onChange(sel.has(v) ? selected.filter((x) => x !== v) : [...selected, v]);
  return (
    <div className="pivot-checklist" ref={ref} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}>
      <input autoFocus placeholder="Search values…" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="pivot-checklist-actions">
        <button className="link" onClick={() => onChange([...new Set([...selected, ...shown.map((v) => v.value)])])}>Select {q ? 'shown' : 'all'}</button>
        <button className="link" onClick={() => onChange(q ? selected.filter((s) => !shown.some((v) => v.value === s)) : [])}>Clear</button>
        <span className="muted small">{selected.length ? `${selected.length} chosen` : 'none chosen = no filter'}</span>
      </div>
      <div className="pivot-checklist-list">
        {shown.map((v) => (
          <label key={String(v.value)} className="check">
            <input type="checkbox" checked={sel.has(v.value)} onChange={() => toggle(v.value)} />
            <span className={v.value === null ? 'null' : ''}>{showV(v.value)}</span>
            <span className="muted small">{v.count.toLocaleString()}</span>
          </label>
        ))}
        {shown.length === 0 && <div className="muted small pad">No value matches.</div>}
      </div>
    </div>
  );
}
