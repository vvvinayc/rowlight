// Queries Claude is running right now, with the time and a Stop button: in the status bar, and with the SQL in ✦ Claude activity.

import React, { useEffect, useState } from 'react';
import type { McpShareInfo } from '../../shared/types';
import { api } from '../api';
import { clock } from '../../shared/claudeLimit';
import { Icon } from './Icon';

/** Short queries are not worth a flash in the status bar. */
const SHOW_AFTER = 2000;

export function ClaudeRunning({ shares, nameOf, detailed }: { shares: Record<string, McpShareInfo>; nameOf(id: string): string; detailed?: boolean }) {
  const all = Object.values(shares).filter((s) => s.running).sort((a, b) => a.running!.since - b.running!.since);
  const [now, setNow] = useState(() => Date.now());
  const key = all.map((s) => s.connectionId + s.running!.id).join();
  useEffect(() => {
    setNow(Date.now());
    if (!key) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [key]);
  const list = all.filter((s) => now - s.running!.since >= SHOW_AFTER);
  if (!list.length) return null;
  const stop = (s: McpShareInfo) => { void api.mcp.stopQuery(s.connectionId, s.running!.id); };
  if (detailed) {
    return (
      <div className="claude-running-list">
        {list.map((s) => (
          <div key={s.connectionId}>
            <span className="spinner">{clock(now - s.running!.since)}</span>
            <b>{nameOf(s.connectionId)}</b>
            <code title={s.running!.sql}>{s.running!.sql.replace(/\s+/g, ' ')}</code>
            <button onClick={() => stop(s)} title="Cancel this query in the database"><Icon name="stop" /><span>Stop</span></button>
          </div>
        ))}
      </div>
    );
  }
  const s = list[0];
  return (
    <span className="status-item claude-running" title={'Claude is running on ' + nameOf(s.connectionId) + ':\n' + s.running!.sql.slice(0, 600)}>
      Claude: {nameOf(s.connectionId)} {clock(now - s.running!.since)}{list.length > 1 ? ` (+${list.length - 1})` : ''}
      <button onClick={() => stop(s)} title={`Stop Claude's query on ${nameOf(s.connectionId)}`}>Stop</button>
    </span>
  );
}
