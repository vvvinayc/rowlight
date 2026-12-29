// Generate SQL → INSERT: choose the columns, see the SQL change at once, copy it. Runs nothing.

import React, { useEffect, useMemo, useState } from 'react';
import type { ChangeSet } from '../../shared/types';
import { insertColumns, keepColumns, missingValues } from '../../shared/insertColumns';
import { errorText } from '../api';
import { CopyButton } from './CopyButton';

interface Props {
  title: string;
  changes: ChangeSet;
  mssql: boolean;
  makeSql(cs: ChangeSet, layout: 'insert'): Promise<string[]>;
  onOpenSql?(sql: string): void;
  onClose(): void;
}

export function InsertDialog({ title, changes, mssql, makeSql, onOpenSql, onClose }: Props) {
  const cols = useMemo(() => insertColumns(changes.edit, changes.inserts), [changes]);
  // The auto-generated id is left out at first: the copy gets a new number.
  const [off, setOff] = useState<ReadonlySet<string>>(() => new Set(cols.auto));
  const [out, setOut] = useState<{ sql: string; error?: string; off?: ReadonlySet<string> }>({ sql: '' });
  const none = cols.all.every((c) => off.has(c));

  useEffect(() => {
    if (none) return;
    let alive = true;
    makeSql({ ...changes, inserts: keepColumns(changes.inserts, cols.all, off) }, 'insert')
      .then((lines) => { if (alive) setOut({ sql: lines.join('\n'), off }); })
      .catch((e) => { if (alive) setOut({ sql: '', error: errorText(e), off }); });
    return () => { alive = false; };
  }, [off, none, changes, cols]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (names: string[], on: boolean) => setOff((o) => { const n = new Set(o); for (const c of names) { if (on) n.delete(c); else n.add(c); } return n; });
  const sql = none ? '' : out.sql;
  // Never copy the text of the choice before.
  const ready = !none && out.off === off && !!sql;
  const missing = missingValues(changes.edit, off, mssql);

  const group = (label: string, names: string[], title: string) => {
    if (!names.length) return null;
    const on = names.filter((c) => !off.has(c)).length;
    return (
      <label className="check" title={`${title}\n${names.join(', ')}`}>
        <input type="checkbox" checked={on === names.length} ref={(el) => { if (el) el.indeterminate = on > 0 && on < names.length; }}
          onChange={(e) => set(names, e.target.checked)} /> {label} <span className="muted">({names.length})</span>
      </label>
    );
  };

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="modal wide insert-dialog" onMouseDown={(e) => e.stopPropagation()} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}>
        <h3>{title}</h3>
        <div className="insert-groups">
          {group('Auto-generated id', cols.auto, 'Off: the database gives the new row its own id. On: the same id as this row, for a copy into another database.')}
          {group('Version, created / updated columns', cols.tracking, 'Found by their names')}
          {group('Columns that are NULL', cols.empty, 'NULL in every one of these rows')}
        </div>
        <div className="insert-body">
          <div className="insert-cols">
            <div className="insert-cols-head">
              <b>Columns</b> <span className="muted">{cols.all.length - off.size} of {cols.all.length}</span>
              <span className="spacer" />
              <button className="link" onClick={() => set(cols.all, true)}>All</button>
              <button className="link" onClick={() => set(cols.all, false)}>None</button>
            </div>
            <div className="insert-list">
              {cols.all.map((c) => (
                <label key={c} className="check" title={c}>
                  <input type="checkbox" checked={!off.has(c)} onChange={(e) => set([c], e.target.checked)} />
                  <span className="name">{c}</span>
                  {cols.auto.includes(c) && <span className="muted small">auto</span>}
                </label>
              ))}
            </div>
          </div>
          <textarea className="value-viewer sql-gen" readOnly value={none ? 'Tick at least one column.' : out.error ? 'Could not generate SQL: ' + out.error : sql} />
        </div>
        {missing.sure.length > 0 && <div className="insert-warn">⚠ Left out, but must have a value: <b>{missing.sure.join(', ')}</b>. The INSERT will probably fail.</div>}
        {missing.maybe.length > 0 && <div className="insert-warn">⚠ Left out and cannot be NULL: <b>{missing.maybe.join(', ')}</b>. The INSERT only works if the table has a default for {missing.maybe.length === 1 ? 'it' : 'them'}.</div>}
        <div className="modal-actions">
          <span className="muted small">Nothing was run. Review before using it.</span>
          <span className="spacer" />
          <CopyButton copy={sql} disabled={!ready} />
          {onOpenSql && <button disabled={!ready} onClick={() => { onOpenSql(sql); onClose(); }}>Open in new tab</button>}
          <button className="primary" autoFocus onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}
