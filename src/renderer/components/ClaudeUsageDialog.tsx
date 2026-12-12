// "Claude" in the status bar: which connections are shared now, how many queries Claude ran, and a switch per connection.

import React, { useEffect, useState } from 'react';
import type { ClaudeUsage, ConnectionConfig, McpShareInfo, SessionInfo } from '../../shared/types';
import { api, unwrap } from '../api';
import { colorOf } from '../../shared/defaults';

interface Props {
  connections: ConnectionConfig[];
  sessions: Record<string, SessionInfo>;
  shares: Record<string, McpShareInfo>;
  /** Changes when Claude ran something. */
  version: number;
  onToggle(connId: string): void;
  onManage(connId: string): void;
  onHistory(connId: string): void;
  onClose(): void;
}

const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

export function ClaudeUsageDialog({ connections, sessions, shares, version, onToggle, onManage, onHistory, onClose }: Props) {
  const [usage, setUsage] = useState<Record<string, ClaudeUsage>>({});
  useEffect(() => { unwrap(api.mcp.usage()).then(setUsage).catch(() => {}); }, [version, shares]);
  const day = today();
  // Shared now, then used before, then the other connected ones (so they can be switched on here).
  const rows = connections
    .filter((c) => shares[c.id] || sessions[c.id] || usage[c.id])
    .sort((a, b) => Number(!!shares[b.id]) - Number(!!shares[a.id]) || (usage[b.id]?.last ?? 0) - (usage[a.id]?.last ?? 0) || a.name.localeCompare(b.name));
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
        {rows.length === 0 ? <p className="muted">Nothing shared yet. Connect to a database, then switch on sharing here or with ✦ on the connection.</p> : (
          <div className="usage-scroll"><table className="usage-table">
            <thead><tr><th>Connection</th><th>Shared</th><th className="n">Today</th><th className="n">Total</th><th className="n" title="Table lists and column look-ups">Look-ups</th><th className="n">Failed</th><th>Last used</th><th /></tr></thead>
            <tbody>
              {rows.map((c) => {
                const u = usage[c.id];
                const on = !!shares[c.id];
                return (
                  <tr key={c.id}>
                    <td className="usage-name" style={{ boxShadow: colorOf(c) ? `inset 3px 0 0 ${colorOf(c)}` : undefined }}>{c.name}</td>
                    <td>
                      <button role="switch" aria-checked={on} aria-label={`Share ${c.name} with Claude`} className={'switch' + (on ? ' on' : '')} disabled={!on && !sessions[c.id]}
                        title={on ? 'Stop sharing' : sessions[c.id] ? 'Share with Claude (read-only)' : 'Connect first to share it'} onClick={() => onToggle(c.id)}><span /></button>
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
          <span className="muted small">Claude can only read. Sharing stops when you switch it off, disconnect or close Rowlight.</span>
          <span className="spacer" />
          <button className="primary" autoFocus onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}
