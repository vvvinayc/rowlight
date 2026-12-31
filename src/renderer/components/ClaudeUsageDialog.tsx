// "Claude" in the status bar: which connections are shared now, how many queries Claude ran, and a switch per connection.

import React, { useEffect, useRef, useState } from 'react';
import type { ClaudeUsage, ConnectionConfig, McpShareInfo, SessionInfo } from '../../shared/types';
import { api, unwrap } from '../api';
import { colorOf } from '../../shared/defaults';
import { CopyButton } from './CopyButton';
import { ClaudeRunning } from './ClaudeRunning';

interface Props {
  connections: ConnectionConfig[];
  sessions: Record<string, SessionInfo>;
  shares: Record<string, McpShareInfo>;
  connecting: Record<string, boolean>;
  /** Changes when Claude ran something. */
  version: number;
  /** On: connects first when needed. Off: only stops sharing, the connection stays open. */
  onToggle(connId: string): void;
  onManage(connId: string): void;
  onHistory(connId: string): void;
  onClose(): void;
}

const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

const place = (order: string[], id: string) => { const i = order.indexOf(id); return i < 0 ? order.length : i; };

export function ClaudeUsageDialog({ connections, sessions, shares, connecting, version, onToggle, onManage, onHistory, onClose }: Props) {
  const [usage, setUsage] = useState<Record<string, ClaudeUsage>>({});
  const [loaded, setLoaded] = useState(false);
  useEffect(() => { unwrap(api.mcp.usage()).then(setUsage).catch(() => {}).finally(() => setLoaded(true)); }, [version, shares]);
  const day = today();
  // Every connection: shared now, then used before, then connected, then by name. The order is kept while the dialog is
  // open, so a row never moves away under the mouse when another one is switched on.
  const order = useRef<string[] | null>(null);
  const sorted = order.current
    ? [...connections].sort((a, b) => place(order.current!, a.id) - place(order.current!, b.id))
    : [...connections].sort((a, b) => Number(!!shares[b.id]) - Number(!!shares[a.id]) || (usage[b.id]?.last ?? 0) - (usage[a.id]?.last ?? 0)
      || Number(!!sessions[b.id]) - Number(!!sessions[a.id]) || a.name.localeCompare(b.name));
  if (loaded && !order.current) order.current = sorted.map((c) => c.id);
  const rows = loaded ? sorted : [];
  const sum = (f: (u: ClaudeUsage) => number) => rows.reduce((n, c) => n + (usage[c.id] ? f(usage[c.id]) : 0), 0);
  const sharedNow = Object.keys(shares).length;
  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="modal claude-usage" onMouseDown={(e) => e.stopPropagation()} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}>
        <h3>✦ Claude activity</h3>
        <div className="usage-tiles">
          <div><b>{sharedNow}</b><span>shared now</span></div>
          <div><b>{sum((u) => u.days[day] ?? 0).toLocaleString()}</b><span>queries today</span></div>
          <div><b>{sum((u) => u.queries).toLocaleString()}</b><span>queries in total</span></div>
          <div><b>{sum((u) => u.failed).toLocaleString()}</b><span>failed</span></div>
        </div>
        <ClaudeRunning detailed shares={shares} nameOf={(id) => connections.find((c) => c.id === id)?.name ?? '?'} />
        {connections.length === 0 ? <p className="muted">No connections yet. Add one first, then switch on sharing here.</p> : (
          <div className="usage-scroll"><table className="usage-table">
            <thead><tr><th>Connection</th><th>Shared</th><th className="n">Today</th><th className="n">Total</th><th className="n" title="Table lists and column look-ups">Look-ups</th><th className="n">Failed</th><th>Last used</th><th /></tr></thead>
            <tbody>
              {rows.map((c) => {
                const u = usage[c.id];
                const on = !!shares[c.id];
                return (
                  <tr key={c.id}>
                    <td className="usage-name" style={{ boxShadow: colorOf(c) ? `inset 3px 0 0 ${colorOf(c)}` : undefined }}>
                      <span className={'dot ' + (sessions[c.id] ? 'on' : connecting[c.id] ? 'busy' : 'off')} title={sessions[c.id] ? 'Connected' : connecting[c.id] ? 'Connecting…' : 'Not connected'} /> {c.name}
                      <CopyButton icon copy={c.name} title="Copy the name, to tell Claude which connection to use" />
                    </td>
                    <td>
                      <button role="switch" aria-checked={on} aria-label={`Share ${c.name} with Claude`} className={'switch' + (on ? ' on' : '')} disabled={!!connecting[c.id]}
                        title={connecting[c.id] ? 'Connecting…' : on ? 'Stop sharing (the connection stays open)' : sessions[c.id] ? 'Share with Claude (read-only)' : 'Connect and share with Claude (read-only)'} onClick={() => onToggle(c.id)}><span /></button>
                    </td>
                    <td className="n">{u?.days[day] ?? 0}</td>
                    <td className="n">{u?.queries.toLocaleString() ?? 0}</td>
                    <td className="n">{u?.lookups.toLocaleString() ?? 0}</td>
                    <td className="n">{u?.failed ?? 0}</td>
                    <td className="muted small">{u?.last ? new Date(u.last).toLocaleString() : 'never'}</td>
                    <td className="usage-links">
                      <button className="link" onClick={() => onHistory(c.id)} title="The queries Claude ran on this connection">Queries</button>
                      {sessions[c.id] && <button className="link" onClick={() => onManage(c.id)} title="Set up Claude Desktop / Claude Code for this connection">Setup</button>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table></div>
        )}
        <div className="modal-actions">
          <span className="muted small">Switching on also connects. Claude can only read. Sharing stops when you switch it off, disconnect or close Rowlight.</span>
          <span className="spacer" />
          <button className="primary" autoFocus onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}
