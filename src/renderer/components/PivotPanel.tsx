// Pivot of the loaded result rows: Rows / Columns / Values, shown as a normal results grid (copy, export, filter).

import React, { useMemo, useState } from 'react';
import { pivot, pivotSql, type Agg, type PivotSpec } from '../../shared/pivot';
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

export function PivotPanel({ columns, data, limited, loading, onLoadAll, sql, dialect, onStatus, onOpenSql, onClose }: Props) {
  const guessCol = () => {
    // A column with few distinct values is a good first "Rows" field (status, type…).
    let best = 0, bestN = Infinity;
    columns.forEach((_, c) => {
      const n = new Set(data.slice(0, 2000).map((r) => String(r[c]))).size;
      if (n > 1 && n < bestN) { best = c; bestN = n; }
    });
    return best;
  };
  const [spec, setSpec] = useState<PivotSpec>(() => ({ rows: [guessCol()], col: -1, agg: 'count', value: 0 }));
  const result = useMemo(() => pivot(columns, data, spec), [columns, data, spec]);
  const set = (p: Partial<PivotSpec>) => setSpec((s) => ({ ...s, ...p }));
  const colValues = useMemo(() => (spec.col >= 0 ? result.columns.slice(spec.rows.length, -1) : []), [result, spec]);
  const options = columns.map((c, i) => <option key={i} value={i}>{c}</option>);

  return (
    <div className="pivot-panel">
      <div className="pivot-config">
        <b>Pivot</b>
        <label>Rows
          <select value={spec.rows[0]} onChange={(e) => set({ rows: [Number(e.target.value), ...spec.rows.slice(1)] })}>{options}</select>
        </label>
        <label>then by
          <select value={spec.rows[1] ?? -1} onChange={(e) => { const v = Number(e.target.value); set({ rows: v >= 0 ? [spec.rows[0], v] : [spec.rows[0]] }); }}>
            <option value={-1}>(none)</option>{options}
          </select>
        </label>
        <label>Columns
          <select value={spec.col} onChange={(e) => set({ col: Number(e.target.value) })}>
            <option value={-1}>(none)</option>{options}
          </select>
        </label>
        <label>Values
          <select value={spec.agg} onChange={(e) => set({ agg: e.target.value as Agg })}>
            <option value="count">Count</option><option value="sum">Sum</option><option value="avg">Average</option>
            <option value="min">Min</option><option value="max">Max</option>
          </select>
          {spec.agg !== 'count' && <select value={spec.value} onChange={(e) => set({ value: Number(e.target.value) })}>{options}</select>}
        </label>
        <span className="spacer" />
        {sql && (
          <button title="The same pivot as a GROUP BY query, to run on the whole table" onClick={async () => {
            const text = pivotSql(sql, columns, spec, colValues, dialect ?? 'mysql');
            if (onOpenSql) onOpenSql(text); else { await api.copyText(text); onStatus?.('Pivot SQL copied'); }
          }}>{onOpenSql ? 'Open as SQL' : 'Copy as SQL'}</button>
        )}
        <button onClick={onClose} title="Back to the rows">✕ Rows view</button>
      </div>
      <div className={'pivot-note' + (limited ? ' warn' : '')}>
        Pivot of {data.length.toLocaleString()} {limited ? 'loaded ' : ''}row{data.length === 1 ? '' : 's'}
        {limited && <> · only the rows loaded so far (row limit). {onLoadAll && <button className="link" disabled={loading} onClick={onLoadAll}>{loading ? 'Loading…' : 'Load all rows'}</button>}{sql && ' or use Open as SQL for the whole table.'}</>}
        {result.truncatedColumns && ' · only the first 60 column values are shown'}
      </div>
      <div className="pivot-grid">
        <ResultsGrid columns={result.columns} rows={result.rows} resetKey={result} exportName="pivot" onStatus={onStatus} pivot={false} />
      </div>
    </div>
  );
}
