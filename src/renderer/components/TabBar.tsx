// The query tabs. With two or more connections: connections on top, below only the tabs of the open connection.
// Both rows always scroll to what is open; a list of all tabs is at the right end.

import React, { useEffect, useRef, useState } from 'react';
import type { ConnectionConfig, SessionInfo } from '../../shared/types';
import { colorOf } from '../../shared/defaults';
import { groupTabs, titleInGroup } from '../../shared/tabGroups';
import { Icon } from './Icon';
import type { TabState } from './QueryTab';

interface Props {
  tabs: TabState[];
  activeId: string | null;
  connections: ConnectionConfig[];
  sessions: Record<string, SessionInfo>;
  dirty: Record<string, boolean>;
  /** Settings → Group tabs by connection. */
  grouped: boolean;
  renaming: { id: string; text: string } | null;
  onRenaming(r: { id: string; text: string } | null): void;
  onFinishRename(save: boolean): void;
  onSelect(t: TabState): void;
  /** Click on a connection in the top row: its tab used last. */
  onSelectConnection(connId: string): void;
  onClose(id: string): void;
  onCloseGroup(connId: string): void;
  onNewTab(connId: string): void;
  onConnect(connId: string): void;
  onDisconnect(connId: string): void;
}

export function TabBar(p: Props) {
  const rows = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; connId: string } | null>(null);
  const [list, setList] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);

  const groups = groupTabs(p.tabs);
  const grouped = p.grouped && groups.length > 1;
  const activeConn = p.tabs.find((t) => t.id === p.activeId)?.connId;
  const conn = (id: string) => p.connections.find((c) => c.id === id);
  // New tab, other tab, tab closed, grouping changed: bring the open tab into view.
  useEffect(() => {
    for (const el of rows.current?.querySelectorAll('.tab.active, .conn-tab.active') ?? []) el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [p.activeId, p.tabs.length, grouped]);

  // The mouse wheel scrolls the row under the mouse sideways (not passive, so the page itself does not scroll).
  useEffect(() => {
    const el = rows.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => { if (e.ctrlKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return; const row = (e.target as HTMLElement).closest('.conn-row, .tabbar'); if (row) { row.scrollLeft += e.deltaY; e.preventDefault(); } };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  useEffect(() => {
    if (!list) return;
    listRef.current?.querySelector('.current')?.scrollIntoView({ block: 'nearest' });
    const close = (e: MouseEvent) => { if (!listRef.current?.contains(e.target as Node)) setList(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setList(false); };
    window.addEventListener('mousedown', close, true);
    window.addEventListener('keydown', esc, true);
    return () => { window.removeEventListener('mousedown', close, true); window.removeEventListener('keydown', esc, true); };
  }, [list]);

  const renderTab = (t: TabState, inGroup: boolean) => {
    const c = conn(t.connId);
    const ro = p.sessions[t.connId]?.readOnly ?? c?.readOnly;
    return (
      <div key={t.id} className={'tab' + (t.id === p.activeId ? ' active' : '') + (ro ? '' : ' writable')}
        style={!colorOf(c) ? undefined : inGroup ? (t.id === p.activeId ? { boxShadow: `inset 0 -3px 0 ${colorOf(c)}` } : undefined) : { borderTop: `3px solid ${colorOf(c)}` }}
        onClick={() => p.onSelect(t)}
        onAuxClick={(e) => e.button === 1 && p.onClose(t.id)}>
        {!inGroup && <span className={'dot ' + (p.sessions[t.connId] ? 'on' : 'off')} />}
        {p.renaming?.id === t.id ? (
          <input className="tab-rename" autoFocus value={p.renaming.text} onFocus={(e) => e.target.select()}
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => p.onRenaming({ id: t.id, text: e.target.value })}
            onBlur={() => p.onFinishRename(true)}
            onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') p.onFinishRename(true); if (e.key === 'Escape') p.onFinishRename(false); }} />
        ) : (
          <span className="tab-label" title={`${c?.name ?? ''}${t.filePath ? ' · ' + t.filePath : ''} · ${t.title}\nDouble-click to rename`}
            onDoubleClick={(e) => { e.stopPropagation(); p.onRenaming({ id: t.id, text: t.title }); }}>
            {/* Without groups every tab shows its connection, so tabs named after a table still say where they run. */}
            {!inGroup && c && !t.title.startsWith(c.name) && <span className="tab-conn">{c.name}</span>}
            <span className="tab-title">{inGroup && c ? titleInGroup(t.title, c.name) : t.title}{p.dirty[t.id] ? ' •' : ''}</span>
          </span>
        )}
        <button className="tab-close" title="Close (Ctrl+W)" onClick={(e) => { e.stopPropagation(); p.onClose(t.id); }}>×</button>
      </div>
    );
  };

  return (
    <div className="tabbar-wrap">
      <div className="tab-rows" ref={rows}>
        {grouped && (
          <div className="conn-row">
            {groups.map((g) => {
              const c = conn(g.connId);
              const color = colorOf(c);
              const unsaved = g.tabs.some((t) => p.dirty[t.id]);
              return (
                <button key={g.connId} className={'conn-tab' + (g.connId === activeConn ? ' active' : '')}
                  style={color && g.connId === activeConn ? { borderColor: color } : undefined}
                  onClick={() => p.onSelectConnection(g.connId)}
                  onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, connId: g.connId }); }}
                  title={`${c?.name ?? ''}: ${g.tabs.length} tab${g.tabs.length === 1 ? '' : 's'} · ${p.sessions[g.connId] ? 'connected' : 'not connected'}${unsaved ? ' · unsaved file' : ''}\nRight-click: new tab, close all, ${p.sessions[g.connId] ? 'disconnect' : 'connect'}`}>
                  {/* Filled in the connection's colour: connected. Only a ring: not connected. */}
                  <span className="conn-dot" style={{ borderColor: color ?? 'var(--muted)', background: p.sessions[g.connId] ? color ?? 'var(--muted)' : 'transparent' }} />
                  <span>{c?.name ?? '?'}</span>
                  <span className="tab-count">{g.tabs.length}{unsaved ? ' •' : ''}</span>
                </button>
              );
            })}
          </div>
        )}
        <div className="tabbar">
          {(grouped ? p.tabs.filter((t) => t.connId === activeConn) : p.tabs).map((t) => renderTab(t, grouped))}
        </div>
      </div>
      {p.tabs.length > 1 && (
        <div className="tab-list-anchor" ref={listRef}>
          <button className={'tab-list-btn' + (list ? ' active' : '')} onClick={() => setList((v) => !v)} title="All open tabs">
            <span>{p.tabs.length}</span><Icon name="chevronDown" />
          </button>
          {list && (
            <div className="dropdown tab-list">
              {groups.map((g) => (
                <React.Fragment key={g.connId}>
                  <div className="tab-list-conn" style={{ borderLeftColor: colorOf(conn(g.connId)) ?? 'var(--border)' }}>
                    <span className={'dot ' + (p.sessions[g.connId] ? 'on' : 'off')} /> {conn(g.connId)?.name ?? '?'}
                  </div>
                  {g.tabs.map((t) => (
                    <button key={t.id} className={'ctx-item' + (t.id === p.activeId ? ' current' : '')} onClick={() => { setList(false); p.onSelect(t); }}>
                      <span className="menu-label">{titleInGroup(t.title, conn(g.connId)?.name ?? '')}{p.dirty[t.id] ? ' •' : ''}</span>
                    </button>
                  ))}
                </React.Fragment>
              ))}
            </div>
          )}
        </div>
      )}
      {menu && (() => {
        const n = p.tabs.filter((t) => t.connId === menu.connId).length;
        const on = !!p.sessions[menu.connId];
        const item = (label: string, act: () => void) => (
          <button className="ctx-item" onClick={() => { setMenu(null); act(); }}>{label}</button>
        );
        return (
          <div className="ctx-backdrop" onMouseDown={() => setMenu(null)} onContextMenu={(e) => { e.preventDefault(); setMenu(null); }}>
            <div className="ctx-menu" style={{ left: Math.min(menu.x, window.innerWidth - 250), top: menu.y }} onMouseDown={(e) => e.stopPropagation()}>
              {item('New query tab here', () => p.onNewTab(menu.connId))}
              <div className="ctx-sep" />
              {item(`Close ${n === 1 ? 'its tab' : `all ${n} tabs`}…`, () => p.onCloseGroup(menu.connId))}
              {item(on ? 'Disconnect' : 'Connect', () => (on ? p.onDisconnect : p.onConnect)(menu.connId))}
            </div>
          </div>
        );
      })()}
    </div>
  );
}
