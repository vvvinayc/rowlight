// Left sidebar: connections, and for connected ones a databases > tables > columns tree.

import React, { useEffect, useReducer, useRef, useState } from 'react';
import type { ConnectionConfig, SessionInfo } from '../../shared/types';
import { colorOf } from '../../shared/defaults';
import { envRank, splitFolder } from '../../shared/folders';
import { Icon } from './Icon';
import { errorText } from '../api';
import { metaCache, subscribe } from '../metaCache';

interface Props {
  connections: ConnectionConfig[];
  sessions: Record<string, SessionInfo>;
  connecting: Record<string, boolean>;
  shared: Record<string, { queries: number }>;
  activeConnId: string | null;
  onSelect(id: string): void;
  /** ✦: start / stop sharing with Claude. */
  onToggleShare(id: string): void;
  onCopyName(name: string): void;
  onConnect(id: string): void;
  onDisconnect(id: string): void;
  /** New connection; with a folder when started from a folder ("New connection here"). */
  onNew(folder?: string): void;
  onImport(): void;
  onExport(): void;
  onEdit(c: ConnectionConfig): void;
  onDelete(c: ConnectionConfig): void;
  onNewTab(id: string): void;
  onOpenTable(connId: string, db: string, table: string): void;
  onTableDetails(connId: string, db: string, table: string): void;
  onInsert(text: string): void;
  /** Move a connection to another folder ("Client / Product"). */
  onSetFolder(c: ConnectionConfig, folder: string): void;
  /** Rename a folder: every connection in it (and its sub-folders) moves. */
  onRenameFolder(from: string, to: string): void;
}

export function Sidebar(p: Props) {
  const [, rerender] = useReducer((x: number) => x + 1, 0);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  // Folders: collapsed ones are remembered (not sensitive, so plain browser storage).
  const [collapsed, setCollapsed] = useState<Set<string>>(() => {
    try { return new Set(JSON.parse(localStorage.getItem('rowlight.foldersCollapsed') ?? '[]')); } catch { return new Set(); }
  });
  const toggleFolder = (key: string) => setCollapsed((c) => {
    const n = new Set(c);
    if (n.has(key)) n.delete(key); else n.add(key);
    try { localStorage.setItem('rowlight.foldersCollapsed', JSON.stringify([...n])); } catch { /* ignore */ }
    return n;
  });
  const [folderMenu, setFolderMenu] = useState<{ x: number; y: number; conn?: ConnectionConfig; folder?: string } | null>(null);
  const [folderAsk, setFolderAsk] = useState<{ title: string; value: string; onOk(v: string): void } | null>(null);
  // Folders made with "+ Folder" before any connection is in them (kept on this PC until a connection moves in).
  const [emptyFolders, setEmptyFolders] = useState<string[]>(() => {
    try { const v = JSON.parse(localStorage.getItem('rowlight.emptyFolders') ?? '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
  });
  const saveEmpty = (list: string[]) => { setEmptyFolders(list); try { localStorage.setItem('rowlight.emptyFolders', JSON.stringify(list)); } catch { /* ignore */ } };
  const norm = (f: string) => f.split('/').map((x) => x.trim()).filter(Boolean).join(' / ');
  const usedFolders = new Set(p.connections.map((c) => norm(c.folder ?? '')));
  const liveEmpty = emptyFolders.filter((f) => !usedFolders.has(f) && ![...usedFolders].some((u) => u.startsWith(f + ' /')));
  const allFolders = [...new Set([...usedFolders, ...liveEmpty].filter(Boolean))].sort();
  const addFolder = (f: string) => { const n = norm(f); if (n && !allFolders.includes(n)) saveEmpty([...liveEmpty, n]); };
  const [dragOver, setDragOver] = useState<string | null>(null);
  const moveTo = (folder: string, connId: string) => {
    const c = p.connections.find((x) => x.id === connId);
    if (c && norm(c.folder ?? '') !== folder) p.onSetFolder(c, folder);
  };
  useEffect(() => subscribe(rerender), []);

  const q = search.trim().toLowerCase();
  // Searching looks through every database, so load all table lists once (one metadata query).
  useEffect(() => {
    if (!q) return;
    for (const id of Object.keys(p.sessions)) metaCache.allTables(id).catch(() => {});
  }, [!!q, p.sessions]);

  // Auto-open the connection + default database when a session starts.
  const seen = useRef(new Set<string>());
  useEffect(() => {
    for (const id of [...seen.current]) if (!p.sessions[id]) seen.current.delete(id);
    for (const s of Object.values(p.sessions)) {
      if (seen.current.has(s.connectionId)) continue;
      seen.current.add(s.connectionId);
      const key = 'c:' + s.connectionId;
      setOpen((o) => new Set(o).add(key).add(`d:${s.connectionId}:${s.currentDatabase}`));
      setErrors((x) => ({ ...x, [key]: '' }));
      metaCache.databases(s.connectionId).catch((e) => setErrors((x) => ({ ...x, [key]: errorText(e) })));
      if (s.currentDatabase) metaCache.tables(s.connectionId, s.currentDatabase).catch(() => {});
    }
  }, [p.sessions]);

  function toggle(key: string, load?: () => Promise<unknown>) {
    setOpen((o) => {
      const n = new Set(o);
      if (n.has(key)) n.delete(key);
      else {
        n.add(key);
        load?.().catch((e) => setErrors((x) => ({ ...x, [key]: errorText(e) })));
      }
      return n;
    });
  }

  function refresh(connId: string) {
    metaCache.clear(connId);
    metaCache.databases(connId).catch(() => {});
    for (const key of open) {
      const m = key.match(/^d:([^:]+):(.*)$/);
      if (m && m[1] === connId) metaCache.tables(connId, m[2]).catch(() => {});
    }
  }

  return (
    <div className="sidebar">
      <div className="sidebar-head">
        <strong>Connections</strong>
        <span className="spacer" />
        <button title="Import connections from a file" onClick={p.onImport}>Import</button>
        <button title="Export connections to a file" onClick={p.onExport} disabled={!p.connections.length}>Export</button>
        <button title="New folder (client, or Client / Product)" onClick={() => setFolderAsk({ title: 'New folder', value: '', onOk: addFolder })}><Icon name="newFolder" /></button>
        <button title="New connection" onClick={() => p.onNew()}><Icon name="add" /><span>New</span></button>
      </div>
      <input className="sidebar-search" placeholder="Search connections and tables…" value={search} onChange={(e) => setSearch(e.target.value)} />
      <div className="tree">
        {p.connections.length === 0 && <div className="muted pad">No connections yet. Click “+ New”.</div>}
        {(() => {
          // Folder tree: Client → (Product) → connections, ordered Production, DR, UAT, Preprod, Dev.
          const tree = new Map<string, Map<string, ConnectionConfig[]>>();
          // Searching: keep connections whose name / folder matches, or (connected) that have a matching table.
          const matches = (c: ConnectionConfig) => {
            if (!q) return true;
            if ((c.name + ' ' + (c.folder ?? '')).toLowerCase().includes(q)) return true;
            if (!p.sessions[c.id]) return false;
            return (metaCache.peekDatabases(c.id) ?? []).some((d) => d.toLowerCase().includes(q) || (metaCache.peekTables(c.id, d) ?? []).some((t) => t.name.toLowerCase().includes(q)));
          };
          for (const c of p.connections.filter(matches)) {
            const [top, sub] = splitFolder(c.folder);
            if (!tree.has(top)) tree.set(top, new Map());
            const t = tree.get(top)!;
            if (!t.has(sub)) t.set(sub, []);
            t.get(sub)!.push(c);
          }
          for (const f of q ? [] : liveEmpty) {
            const [top, sub] = splitFolder(f);
            if (!tree.has(top)) tree.set(top, new Map());
            if (!tree.get(top)!.has(sub)) tree.get(top)!.set(sub, []);
          }
          const byEnv = (a: ConnectionConfig, b: ConnectionConfig) => envRank(a.name) - envRank(b.name) || a.name.localeCompare(b.name);
          const head = (key: string, label: string, list: ConnectionConfig[], indent: number, folderPath: string) => {
            const on = list.filter((c) => p.sessions[c.id]).length;
            return (
              <div key={'f:' + key} className={'node folder' + (dragOver === folderPath ? ' drop' : '')} style={{ paddingLeft: 6 + indent }}
                onClick={() => toggleFolder(key)}
                onContextMenu={(e) => { e.preventDefault(); setFolderMenu({ x: e.clientX, y: e.clientY, folder: folderPath }); }}
                onDragOver={(e) => { if (e.dataTransfer.types.includes('text/rowlight-conn')) { e.preventDefault(); setDragOver(folderPath); } }}
                onDragLeave={() => setDragOver((d) => (d === folderPath ? null : d))}
                onDrop={(e) => { e.preventDefault(); setDragOver(null); const id = e.dataTransfer.getData('text/rowlight-conn'); if (id) moveTo(folderPath, id); }}
                title="Click: open / close · Drop a connection here to move it · Right-click: more">
                <span className="twisty">{collapsed.has(key) ? '▸' : '▾'}</span>
                <span className="icon"><Icon name="folder" /></span>
                <span className="label">{label}</span>
                <span className="muted small">{on ? `${on} connected · ` : ''}{list.length || 'empty'}</span>
              </div>
            );
          };
          const out: React.ReactNode[] = [];
          if (q && !tree.size) out.push(<div key="nomatch" className="muted pad">No connection or table matches “{search}”.</div>);
          for (const top of [...tree.keys()].sort((a, b) => (a === 'Other' ? 1 : b === 'Other' ? -1 : a.localeCompare(b)))) {
            const subs = tree.get(top)!;
            const all = [...subs.values()].flat();
            out.push(head('F:' + top, top, all, 0, top));
            if (collapsed.has('F:' + top) && !q) continue;
            for (const sub of [...subs.keys()].filter(Boolean).sort()) {
              const key = 'F:' + top + ' / ' + sub;
              out.push(head(key, sub, subs.get(sub)!, 14, top + ' / ' + sub));
              if (!collapsed.has(key) || q) out.push(...[...subs.get(sub)!].sort(byEnv).map((c) => renderConn(c, 24)));
              if (!collapsed.has(key) && !subs.get(sub)!.length) out.push(<div key={'e:' + key} className="node muted small folder-empty" style={{ paddingLeft: 46 }}>Drag a connection here</div>);
            }
            out.push(...[...(subs.get('') ?? [])].sort(byEnv).map((c) => renderConn(c, 12)));
            if (!all.length) out.push(<div key={'e:' + top} className="node muted small folder-empty" style={{ paddingLeft: 32 }}>Drag a connection here, or right-click → New connection here</div>);
          }
          return out;
        })()}
        {folderMenu && (
          <div className="ctx-backdrop" onMouseDown={() => setFolderMenu(null)} onContextMenu={(e) => { e.preventDefault(); setFolderMenu(null); }}>
            <div className="ctx-menu" style={{ left: folderMenu.x, top: folderMenu.y }} onMouseDown={(e) => e.stopPropagation()}>
              {folderMenu.conn && (() => {
                const c = folderMenu.conn;
                return <>
                  <button className="ctx-item" onClick={() => { setFolderMenu(null); setFolderAsk({ title: `Move “${c.name}” to folder`, value: c.folder ?? '', onOk: (v) => p.onSetFolder(c, v) }); }}>📁 Move to folder…</button>
                  {p.sessions[c.id]
                    ? <>
                      <button className="ctx-item" onClick={() => { setFolderMenu(null); p.onToggleShare(c.id); }}>✦ {p.shared[c.id] ? 'Stop sharing with Claude' : 'Share with Claude'}</button>
                      <button className="ctx-item" onClick={() => { setFolderMenu(null); p.onDisconnect(c.id); }}>⏏ Disconnect</button>
                    </>
                    : <button className="ctx-item" onClick={() => { setFolderMenu(null); p.onConnect(c.id); }}>▶ Connect</button>}
                  <button className="ctx-item" title="To tell Claude which connection to use" onClick={() => { setFolderMenu(null); p.onCopyName(c.name); }}>⧉ Copy name</button>
                  <button className="ctx-item" onClick={() => { setFolderMenu(null); p.onEdit(c); }}>✎ Edit connection</button>
                </>;
              })()}
              {folderMenu.folder && (() => {
                const f = folderMenu.folder;
                const inside = p.connections.filter((c) => { const x = norm(c.folder ?? ''); return x === f || x.startsWith(f + ' /'); }).length;
                const close = () => setFolderMenu(null);
                return <>
                  <button className="ctx-item" onClick={() => { close(); p.onNew(f); }}>＋ New connection here</button>
                  {!f.includes('/') && <button className="ctx-item" onClick={() => { close(); setFolderAsk({ title: `New sub-folder in “${f}”`, value: '', onOk: (v) => addFolder(f + ' / ' + v) }); }}>📁 New sub-folder…</button>}
                  <button className="ctx-item" onClick={() => { close(); setFolderAsk({ title: `Rename folder “${f}”`, value: f, onOk: (v) => {
                    const to = norm(v);
                    saveEmpty(liveEmpty.map((x) => (x === f || x.startsWith(f + ' /') ? to + x.slice(f.length) : x)));
                    if (inside) p.onRenameFolder(f, to);
                  } }); }}>✎ Rename folder…</button>
                  <button className="ctx-item" disabled={inside > 0} title={inside ? `Move its ${inside} connection(s) out first` : 'Remove this empty folder'}
                    onClick={() => { close(); saveEmpty(liveEmpty.filter((x) => x !== f && !x.startsWith(f + ' /'))); }}>🗑 Delete folder{inside ? ` (has ${inside})` : ''}</button>
                </>;
              })()}
            </div>
          </div>
        )}
        {folderAsk && (
          <div className="modal-backdrop" onMouseDown={() => setFolderAsk(null)}>
            <form className="modal folder-ask" onMouseDown={(e) => e.stopPropagation()}
              onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setFolderAsk(null); } }}
              onSubmit={(e) => { e.preventDefault(); const v = folderAsk.value.trim(); if (v) folderAsk.onOk(v); setFolderAsk(null); }}>
              <h3>{folderAsk.title}</h3>
              <input autoFocus list="rowlight-folders" value={folderAsk.value} onFocus={(e) => e.target.select()}
                onChange={(e) => setFolderAsk({ ...folderAsk, value: e.target.value })} placeholder="Client / Product, e.g. KGFS / LP" />
              <datalist id="rowlight-folders">{allFolders.map((f) => <option key={f} value={f} />)}</datalist>
              <div className="muted small">Use “/” for a sub-folder: <code>KGFS / LP</code>. Just <code>KGFS</code> keeps it at the client level.</div>
              <div className="modal-actions"><span className="spacer" />
                <button type="button" onClick={() => setFolderAsk(null)}>Cancel</button>
                <button type="submit" className="primary">OK</button>
              </div>
            </form>
          </div>
        )}
      </div>
    </div>
  );

  function renderConn(c: ConnectionConfig, indent: number) {
          const s = p.sessions[c.id];
          const ckey = 'c:' + c.id;
          const isOpen = !!s && open.has(ckey);
          const dbs = s ? metaCache.peekDatabases(c.id) : undefined;
          return (
            <div key={c.id} style={{ marginLeft: indent }}
              onContextMenu={(e) => { if ((e.target as HTMLElement).closest('.node.conn')) { e.preventDefault(); setFolderMenu({ x: e.clientX, y: e.clientY, conn: c }); } }}>
              <div className={'node conn' + (p.activeConnId === c.id ? ' active' : '')} draggable
                onDragStart={(e) => { e.dataTransfer.setData('text/rowlight-conn', c.id); e.dataTransfer.effectAllowed = 'move'; }}
                onDragEnd={() => setDragOver(null)}
                style={{ boxShadow: colorOf(c) ? `inset 4px 0 0 ${colorOf(c)}` : undefined }}
                onClick={() => { p.onSelect(c.id); if (s) toggle(ckey); }}
                onDoubleClick={() => !s && p.onConnect(c.id)}>
                <span className={'dot ' + (s ? 'on' : p.connecting[c.id] ? 'busy' : 'off')} />
                <span className="label" title={`${c.name}\n${c.folder ? 'Folder: ' + c.folder + '\n' : ''}${c.type === 'mysql' ? 'MySQL' : 'SQL Server'} · ${c.user}@${c.host}:${c.port}${c.ssh.enabled ? (c.ssh.profileId ? ' via SSH profile' : ' via ' + c.ssh.host) : ''}`}>{c.name}</span>
                {c.readOnly && <span className="badge ro" title="Read-only">RO</span>}
                {!!p.shared[c.id] && <button className="badge ai" title={`Shared with Claude (read-only) · ${p.shared[c.id].queries} requests so far\nClick: stop sharing`}
                  onClick={(e) => { e.stopPropagation(); p.onToggleShare(c.id); }}>✦ {p.shared[c.id].queries}</button>}
                <span className={'node-actions' + (p.activeConnId === c.id ? ' row' : '')} onClick={(e) => e.stopPropagation()}>
                  {s ? (
                    <>
                      <button title={`New query tab for ${c.name}`} onClick={() => p.onNewTab(c.id)}>SQL</button>
                      {p.activeConnId === c.id && <>
                      <button className={p.shared[c.id] ? 'ai-on' : ''} title={p.shared[c.id] ? 'Shared with Claude. Click: stop sharing' : 'Share with Claude (read-only)'} onClick={() => p.onToggleShare(c.id)}><Icon name="sparkle" /></button>
                      <button title="Reload databases and tables" onClick={() => refresh(c.id)}><Icon name="refresh" /></button>
                      <button title="Disconnect" onClick={() => p.onDisconnect(c.id)}><Icon name="disconnect" /></button>
                      </>}
                    </>
                  ) : (
                    <button title="Connect" disabled={p.connecting[c.id]} onClick={() => p.onConnect(c.id)}>{p.connecting[c.id] ? '…' : 'Connect'}</button>
                  )}
                  {p.activeConnId === c.id && <>
                  <button title="Edit" onClick={() => p.onEdit(c)}><Icon name="edit" /></button>
                  <button title="Delete" onClick={() => p.onDelete(c)}><Icon name="trash" /></button>
                  </>}
                </span>
              </div>
              {isOpen && errors[ckey] && <div className="node err" style={{ paddingLeft: 24 }}>{errors[ckey]}</div>}
              {isOpen && dbs?.map((db) => {
                const dkey = `d:${c.id}:${db}`;
                const dbOpen = open.has(dkey);
                const tables = metaCache.peekTables(c.id, db);
                const shown = q ? tables?.filter((t) => t.name.toLowerCase().includes(q)) : tables;
                if (q && !db.toLowerCase().includes(q) && !(shown && shown.length)) return null;
                return (
                  <div key={dkey}>
                    <div className="node db" style={{ paddingLeft: 20 }} onClick={() => toggle(dkey, () => metaCache.tables(c.id, db))}>
                      <span className="twisty">{dbOpen || (q && shown?.length) ? '▾' : '▸'}</span>
                      <span className="icon">🛢</span>
                      <span className="label">{db}</span>
                      {s.currentDatabase === db && <span className="badge">default</span>}
                      {tables && <span className="muted small">{q ? `${shown?.length}/` : ''}{tables.length}</span>}
                    </div>
                    {errors[dkey] && <div className="node err" style={{ paddingLeft: 40 }}>{errors[dkey]}</div>}
                    {(dbOpen || (q && shown?.length)) && !tables && <div className="node muted" style={{ paddingLeft: 40 }}>Loading…</div>}
                    {(dbOpen || (q && shown?.length)) && shown?.map((t) => {
                      const tkey = `t:${c.id}:${db}:${t.name}`;
                      const tOpen = open.has(tkey);
                      const cols = metaCache.peekColumns(c.id, db, t.name);
                      return (
                        <div key={tkey}>
                          <div className="node table" style={{ paddingLeft: 36 }}
                            onClick={() => toggle(tkey, () => metaCache.columns(c.id, db, t.name))}
                            onDoubleClick={() => p.onOpenTable(c.id, db, t.name)}
                            title="Click: columns · Double-click: SELECT top rows · Right-click: insert name">
                            <span className="twisty">{tOpen ? '▾' : '▸'}</span>
                            <span className="icon">{t.kind === 'view' ? '👁' : '▦'}</span>
                            <span className="label" onContextMenu={(e) => { e.preventDefault(); p.onInsert(t.name); }}>{t.name}</span>
                            <button className="info-btn" title="Table details: columns, indexes, foreign keys, CREATE statement"
                              onClick={(e) => { e.stopPropagation(); p.onTableDetails(c.id, db, t.name); }}
                              onDoubleClick={(e) => e.stopPropagation()}>ⓘ</button>
                          </div>
                          {errors[tkey] && <div className="node err" style={{ paddingLeft: 56 }}>{errors[tkey]}</div>}
                          {tOpen && !cols && <div className="node muted" style={{ paddingLeft: 56 }}>Loading…</div>}
                          {tOpen && cols?.map((col) => (
                            <div key={col.name} className="node col" style={{ paddingLeft: 56 }} onDoubleClick={() => p.onInsert(col.name)} title="Double-click to insert">
                              <span className="icon">{col.key === 'PRI' ? '🔑' : '·'}</span>
                              <span className="label">{col.name}</span>
                              <span className="muted small">{col.type}{col.nullable ? '' : ' not null'}</span>
                            </div>
                          ))}
                        </div>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          );
  }
}
