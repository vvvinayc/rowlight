// Saved queries: "☆ Save" in a query tab asks for a name; Ctrl+P (or ★ Saved) finds one by typing a few words.

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { deleteSaved, importSaved, listSaved, markUsed, onSavedChange, saveQuery, searchSaved, suggestName, updateSaved, type SavedQuery } from '../savedQueries';
import { formatEditor, monaco } from '../monacoSetup';
import { api, errorText, unwrap } from '../api';
import { clashes, fromFile, mergeText, toFile } from '../../shared/savedTransfer';
import type { ConnectionConfig } from '../../shared/types';

interface SaveProps {
  sql: string;
  connName: string;
  /** The saved query this tab was opened from: offers "Update" besides "Save as new". */
  savedId?: string;
  onClose(): void;
  onStatus(m: string): void;
  /** The tab now belongs to this saved query (later saves offer to update it). */
  onSaved?(q: SavedQuery): void;
}

export function SaveQueryDialog({ sql, connName, savedId, onClose, onStatus, onSaved }: SaveProps) {
  const from = useMemo(() => (savedId ? listSaved().find((q) => q.id === savedId) : undefined), [savedId]);
  const [name, setName] = useState(() => from?.name ?? suggestName(sql));
  const exists = useMemo(() => searchSaved('').some((q) => q.name.toLowerCase() === name.trim().toLowerCase()), [name]);
  const sameName = !!from && name.trim().toLowerCase() === from.name.toLowerCase();
  const update = () => {
    if (!from || !name.trim()) return;
    updateSaved(from.id, { name: name.trim(), sql, connName, used: Date.now() });
    onStatus(`Updated the saved query "${name.trim()}".`);
    onSaved?.({ ...from, name: name.trim(), sql });
    onClose();
  };
  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <form className="modal save-query" onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) return;
          if (from && sameName) { update(); return; }
          const q = saveQuery(name.trim(), sql, connName);
          onStatus(`Saved query "${name.trim()}". Ctrl+P finds it.`);
          onSaved?.(q);
          onClose();
        }}>
        <h3>☆ Save query</h3>
        {from && <div className="muted small">This tab was opened from the saved query <b>{from.name}</b>.</div>}
        <label className="muted small">Name (you find it later by typing a few words of the name or the SQL)</label>
        <input autoFocus value={name} onFocus={(e) => e.target.select()} onChange={(e) => setName(e.target.value)} />
        <pre className="saved-sql">{sql.trim()}</pre>
        <div className="modal-actions">
          {exists && !sameName && <span className="muted small">A saved query with this name exists: it will be replaced.</span>}
          <span className="spacer" />
          <button type="button" onClick={onClose}>Cancel</button>
          {from ? <>
            <button type="submit" disabled={!name.trim() || sameName}
              title={sameName ? 'Change the name to keep both' : 'Keep the old one and save this as another query'}>{exists && !sameName ? 'Replace' : 'Save as new'}</button>
            <button type="button" className="primary" disabled={!name.trim()} onClick={update}
              title="Replace the SQL of the saved query (its use count is kept)">Update “{from.name.length > 30 ? from.name.slice(0, 30) + '…' : from.name}”</button>
          </> : <button type="submit" className="primary" disabled={!name.trim()}>{exists ? 'Replace' : 'Save'}</button>}
        </div>
      </form>
    </div>
  );
}

interface PaletteProps {
  connName: string | null;
  /** For searching by folder: the folder of the connection a query was saved from. */
  connections: ConnectionConfig[];
  onClose(): void;
  /** Opens the SQL in a new tab of the current connection; run = also run it. */
  onOpen(q: SavedQuery, run: boolean): void;
  onInsert(q: SavedQuery): void;
}

/** ✎ Edit: the name and the SQL of a saved query, in a SQL editor (colours, Shift+Alt+F formats). */
function EditSavedDialog({ item, language, onClose }: { item: SavedQuery; language: string; onClose(): void }) {
  const [name, setName] = useState(item.name);
  const host = useRef<HTMLDivElement>(null);
  const ed = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const clash = useMemo(() => listSaved().some((q) => q.id !== item.id && q.name.toLowerCase() === name.trim().toLowerCase()), [name, item.id]);
  useEffect(() => {
    const model = monaco.editor.createModel(item.sql, language);
    const editor = monaco.editor.create(host.current!, {
      model, automaticLayout: true, minimap: { enabled: false }, fontSize: 13, scrollBeyondLastLine: false,
      wordWrap: 'on', lineNumbers: 'on', renderLineHighlight: 'none', fixedOverflowWidgets: true,
    });
    ed.current = editor;
    return () => { editor.dispose(); model.dispose(); };
  }, [item.sql, language]);
  const save = () => {
    const sql = ed.current?.getValue() ?? item.sql;
    if (!name.trim() || !sql.trim() || clash) return;
    updateSaved(item.id, { name: name.trim(), sql });
    onClose();
  };
  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="modal edit-saved" onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape') onClose();
          if (e.key === 's' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); save(); }
        }}>
        <h3>✎ Edit saved query</h3>
        <label className="muted small">Name</label>
        <input autoFocus value={name} onChange={(e) => setName(e.target.value)} />
        <label className="muted small">SQL</label>
        <div className="edit-saved-sql" ref={host} />
        <div className="modal-actions">
          {clash && <span className="err small">Another saved query already has this name.</span>}
          <span className="muted small">{item.uses ? `Used ${item.uses}× (kept)` : ''}</span>
          <span className="spacer" />
          <button onClick={() => { if (ed.current) formatEditor(ed.current); }} title="Format the SQL">Format</button>
          <button onClick={onClose}>Cancel</button>
          <button className="primary" onClick={save} disabled={!name.trim() || clash} title="Ctrl+S">Save</button>
        </div>
      </div>
    </div>
  );
}

export function SavedQueriesDialog({ connName, connections, onClose, onOpen, onInsert }: PaletteProps) {
  const [q, setQ] = useState('');
  const [version, setVersion] = useState(0);
  const [pick, setPick] = useState(0);
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [editing, setEditing] = useState<SavedQuery | null>(null);
  const connByName = (n?: string) => (n ? connections.find((c) => c.name === n) : undefined);
  const folderOf = (n: string) => connByName(n)?.folder?.trim() || undefined;
  useEffect(() => onSavedChange(() => setVersion((v) => v + 1)), []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const list = useMemo(() => searchSaved(q, folderOf), [q, version, connections]);
  useEffect(() => setPick(0), [q]);
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => { listRef.current?.querySelector('.saved-item.picked')?.scrollIntoView({ block: 'nearest' }); }, [pick]);
  const cur = list[Math.min(pick, list.length - 1)];
  // ---- export / import ----
  const [note, setNote] = useState<{ text: string; err?: boolean } | null>(null);
  const [clash, setClash] = useState<{ queries: ReturnType<typeof fromFile>; names: string[] } | null>(null);
  const doExport = async () => {
    try {
      const file = await unwrap(api.exportSaved(toFile(list)));
      if (file) setNote({ text: `Exported ${list.length} quer${list.length === 1 ? 'y' : 'ies'} to ${file}. The file is plain text (not encrypted).` });
    } catch (e) { setNote({ text: 'Export failed: ' + errorText(e), err: true }); }
  };
  const addAll = (queries: ReturnType<typeof fromFile>, mode: 'both' | 'replace') => { setClash(null); setNote({ text: mergeText(importSaved(queries, mode)) + '.' }); };
  const doImport = async () => {
    try {
      const text = await unwrap(api.importSaved());
      if (text === null) return;
      const queries = fromFile(text);
      const names = clashes(listSaved(), queries);
      if (names.length) { setNote(null); setClash({ queries, names }); } else addAll(queries, 'both');
    } catch (e) { setNote({ text: 'Import failed: ' + errorText(e), err: true }); }
  };
  const open = (item: SavedQuery | undefined, run: boolean) => { if (!item) return; markUsed(item.id); onOpen(item, run); onClose(); };

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="modal saved-queries" onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (renaming || editing) return;
          if (e.key === 'Escape') { e.stopPropagation(); onClose(); }
          else if (e.key === 'ArrowDown') { e.preventDefault(); setPick((p) => Math.min(list.length - 1, p + 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setPick((p) => Math.max(0, p - 1)); }
          else if (e.key === 'Enter' && (e.target as HTMLElement).tagName !== 'BUTTON') { e.preventDefault(); e.stopPropagation(); open(cur, e.ctrlKey); }
        }}>
        <h3>★ Saved queries</h3>
        <input autoFocus className="shortcuts-search" value={q} onChange={(e) => setQ(e.target.value)}
          placeholder="Type a few words of the name, the SQL, the connection or its folder…" />
        {clash && (
          <div className="saved-note clash">
            <span title={clash.names.join('\n')}>{clash.names.length === 1 ? <><b>{clash.names[0]}</b> already exists with different SQL.</> : <><b>{clash.names.length} queries</b> already exist with different SQL ({clash.names.slice(0, 3).join(', ')}{clash.names.length > 3 ? '…' : ''}).</>}</span>
            <span className="spacer" />
            <button className="primary" onClick={() => addAll(clash.queries, 'both')} title="The imported ones get “(2)” after their name">Keep both</button>
            <button onClick={() => addAll(clash.queries, 'replace')} title="Your SQL is replaced by the imported SQL">Replace mine</button>
            <button onClick={() => setClash(null)}>Cancel</button>
          </div>
        )}
        {note && <div className={'saved-note' + (note.err ? ' err' : '')}><span>{note.text}</span><span className="spacer" /><button className="link" onClick={() => setNote(null)}>×</button></div>}
        <div className="saved-list" ref={listRef}>
          {list.length === 0 && (
            <div className="muted pad">{q ? `No saved query matches “${q}”.` : 'No saved queries yet. In a query tab, put the cursor in a query and click ☆ Save.'}</div>
          )}
          {list.map((item, i) => (
            <div key={item.id} className={'saved-item' + (item === cur ? ' picked' : '')}
              onMouseEnter={() => setPick(i)} onDoubleClick={() => open(item, false)}>
              <div className="saved-head">
                {renaming?.id === item.id ? (
                  <input autoFocus value={renaming.name} onChange={(e) => setRenaming({ ...renaming, name: e.target.value })}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === 'Enter' && renaming.name.trim()) { updateSaved(item.id, { name: renaming.name.trim() }); setRenaming(null); }
                      if (e.key === 'Escape') setRenaming(null);
                    }} onBlur={() => setRenaming(null)} />
                ) : <b>{item.name}</b>}
                <span className="muted small">{item.connName ? (folderOf(item.connName) ? folderOf(item.connName) + ' › ' : '') + item.connName + ' · ' : ''}{item.uses ? `used ${item.uses}×` : 'not used yet'}</span>
                <span className="spacer" />
                <span className="saved-actions">
                  <button title="Open in a new tab and run it (Ctrl+Enter)" onClick={() => open(item, true)}>▶ Run</button>
                  <button title="Open in a new tab (Enter)" onClick={() => open(item, false)}>Open</button>
                  <button title="Insert at the cursor in the current tab" onClick={() => { markUsed(item.id); onInsert(item); onClose(); }}>Insert</button>
                  <button title="Edit the name and the SQL" onClick={() => setEditing(item)}>✎ Edit</button>
                  <button title="Delete" onClick={() => { if (window.confirm(`Delete the saved query "${item.name}"?`)) deleteSaved(item.id); }}>🗑</button>
                </span>
              </div>
              <pre className="saved-sql">{item.sql.trim().split('\n').slice(0, 4).join('\n')}{item.sql.trim().split('\n').length > 4 ? '\n…' : ''}</pre>
            </div>
          ))}
        </div>
        <div className="modal-actions">
          <span className="muted small">↑↓ pick · Enter: open in a new {connName ?? ''} tab · Ctrl+Enter: open and run · double-click: open</span>
          <span className="spacer" />
          <button onClick={doImport} title="Add the queries of an exported file to yours">Import…</button>
          <button onClick={doExport} disabled={!list.length} title={`Save the ${q ? 'queries shown' : 'saved queries'} to a file, for a colleague or another PC. Plain text, not encrypted.`}>Export {q ? `${list.length} shown` : 'all'}…</button>
          <button onClick={onClose}>Close</button>
        </div>
        {editing && <EditSavedDialog item={editing}
          language={connByName(editing.connName)?.type === 'mssql' ? 'sql' : 'mysql'}
          onClose={() => { setEditing(null); setTimeout(() => listRef.current?.closest<HTMLElement>('.modal')?.querySelector<HTMLInputElement>('input')?.focus(), 0); }} />}
      </div>
    </div>
  );
}
