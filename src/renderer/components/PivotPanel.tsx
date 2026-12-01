// Pivot of the loaded result rows, like an Excel pivot table: several Rows (with sub-totals), Columns and Values.
// The result is a normal results grid (copy, export, filter).

import React, { useMemo, useState } from 'react';
import { numericColumns, pivot, pivotSql, valueLabel, type Agg, type PivotSpec, type PivotValue } from '../../shared/pivot';
import { api } from '../api';
import { ResultsGrid } from './ResultsGrid';

interface Props {
  columns: string[];
  /** The rows shown in the grid (after its filters), as values. */
  data: unknown[][];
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

export function PivotPanel({ columns, data, limited, loading, onLoadAll, sql, dialect, onStatus, onOpenSql, onClose }: Props) {
  // Joins often return the same name twice (id, status…): show them as "id" and "id (2)" so they can be told apart.
  const labels = useMemo(() => {
    const seen = new Map<string, number>();
    return columns.map((c) => { const n = (seen.get(c) ?? 0) + 1; seen.set(c, n); return n > 1 ? `${c} (${n})` : c; });
  }, [columns]);
  const dupNames = useMemo(() => [...new Set(columns.filter((c, i) => columns.indexOf(c) !== i))], [columns]);
  const numeric = useMemo(() => numericColumns(columns, data), [columns, data]);
  const [spec, setSpec] = useState<PivotSpec>(() => {
    // First Rows field: a column with few distinct values (status, state, type…).
    let best = 0, bestN = Infinity;
    columns.forEach((_, c) => {
      const n = new Set(data.slice(0, 2000).map((r) => String(r[c]))).size;
      if (n > 1 && n < bestN) { best = c; bestN = n; }
    });
    return { rows: [best], cols: [], values: [{ agg: 'count', field: 0 }] };
  });
  const result = useMemo(() => pivot(labels, data, spec), [labels, data, spec]);
  const used = new Set([...spec.rows, ...spec.cols]);

  const addSelect = (label: string, onPick: (c: number) => void, only?: number[]) => (
    <select className="pivot-add" value="" onChange={(e) => { if (e.target.value !== '') onPick(Number(e.target.value)); }}>
      <option value="">{label}</option>
      {(only ?? columns.map((_, i) => i)).filter((i) => !used.has(i) || only).map((i) => <option key={i} value={i}>{labels[i]}</option>)}
    </select>
  );
  const chip = (text: string, onRemove: () => void, extra?: React.ReactNode, key?: string | number) => (
    <span key={key ?? text} className="pivot-chip">{extra ?? text}<button title="Remove" onClick={onRemove}>×</button></span>
  );
  const setValue = (i: number, v: Partial<PivotValue>) => setSpec((s) => ({ ...s, values: s.values.map((x, j) => (j === i ? { ...x, ...v } : x)) }));
  const fieldFor = (agg: Agg, current: number) => (agg === 'count' ? current : numeric.includes(current) ? current : numeric[0] ?? current);

  async function openSql() {
    if (!sql) return;
    const text = pivotSql(sql, columns, spec, spec.cols.length ? result.colValues : [], dialect ?? 'mysql');
    if (onOpenSql) onOpenSql(text); else { await api.copyText(text); onStatus?.('Pivot SQL copied'); }
  }

  return (
    <div className="pivot-panel">
      <div className="pivot-config">
        <div className="pivot-line">
          <span className="pivot-label">Rows</span>
          {spec.rows.map((c, i) => chip(labels[c], () => setSpec((s) => ({ ...s, rows: s.rows.filter((_, j) => j !== i) })), undefined, 'r' + c))}
          {addSelect('+ add row field', (c) => setSpec((s) => ({ ...s, rows: [...s.rows, c] })))}
          <span className="spacer" />
          {sql && <button title="The same pivot as a GROUP BY query, to run on the whole table" onClick={openSql}>{onOpenSql ? 'Open as SQL' : 'Copy as SQL'}</button>}
          <button onClick={onClose} title="Back to the rows">✕ Rows view</button>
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
        Pivot of {data.length.toLocaleString()} {limited ? 'loaded ' : ''}row{data.length === 1 ? '' : 's'}
        {spec.rows.length > 1 && ' · sub-totals after each group'}
        {limited && <> · only the rows loaded so far (row limit). {onLoadAll && <button className="link" disabled={loading} onClick={onLoadAll}>{loading ? 'Loading…' : 'Load all rows'}</button>}{sql && ' or use Open as SQL for the whole table.'}</>}
        {result.truncatedColumns && ' · only the first 60 column combinations are shown'}
        {dupNames.length > 0 && <> · the result has columns with the same name ({dupNames.join(', ')}): for Open as SQL give them aliases in your query, e.g. <code>la.id AS loan_id</code></>}
      </div>
      <div className="pivot-grid">
        <ResultsGrid columns={result.columns} rows={result.rows} resetKey={result} exportName="pivot" onStatus={onStatus} pivot={false} />
      </div>
    </div>
  );
}
