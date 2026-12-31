// "Share with Claude": start/stop the local read-only MCP server for one connection,
// connect the Claude apps (one time, for all connections), or show the raw HTTP command.

import React, { useEffect, useState } from 'react';
import type { ConnectionConfig, McpShareInfo } from '../../shared/types';
import type { ClaudeSetup } from '../../shared/claudeShares';
import { api, errorText, unwrap } from '../api';
import { CopyButton } from './CopyButton';
import { defaultReadOnlyForName } from '../../shared/defaults';
import { limitText } from '../../shared/claudeLimit';

interface Props {
  conn: ConnectionConfig;
  info?: McpShareInfo;
  /** Seconds a query of Claude may run (Settings). */
  limit: number;
  onStart(): Promise<void>;
  onStop(): Promise<void>;
  onClose(): void;
}

export function ShareDialog({ conn, info, limit, onStart, onStop, onClose }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [setup, setSetup] = useState<ClaudeSetup | null>(null);
  const [changing, setChanging] = useState(false);
  const [justChanged, setJustChanged] = useState<'connectClaude' | 'disconnectClaude' | null>(null);
  const [showCode, setShowCode] = useState(false);
  // PROD / DR (by name, or coloured red): results leave this PC, so ask for an explicit OK first.
  const looksProd = defaultReadOnlyForName(conn.name) || conn.color === 'red';
  const [ack, setAck] = useState(false);

  useEffect(() => {
    unwrap(api.mcp.setup(conn.id)).then(setSetup).catch((e) => setError(errorText(e)));
  }, [conn.id]);

  const both = setup ? [['Claude desktop app', setup.desktop] as const, ['Claude Code (VS Code, terminal, Code tab)', setup.code] as const].filter(([, a]) => a.found) : [];
  const apps = both.map(([name]) => name);
  const connected = both.filter(([, a]) => a.connected).map(([name]) => name);
  const todo = both.some(([, a]) => !a.connected || a.old > 0);

  async function act(fn: () => Promise<void>) {
    setBusy(true);
    setError('');
    try { await fn(); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  }

  const change = (what: 'connectClaude' | 'disconnectClaude') => act(async () => {
    setChanging(true);
    try {
      const r = await unwrap(api.mcp[what](conn.id));
      setSetup(r);
      setJustChanged(what);
      if (r.errors.length) setError(r.errors.join('\n\n'));
    } finally { setChanging(false); }
  });

  return (
    <div className="modal-backdrop">
      <div className="modal share-dialog" onKeyDown={(e) => e.key === 'Escape' && onClose()}>
        <h3>✦ Share “{conn.name}” with Claude</h3>

        {/* ---- Step 1: connect Claude (one time, for all connections) ---- */}
        <div className="share-step">
          <div className="step-no">1</div>
          <div className="step-body">
            <div><b>Connect Claude</b> <span className="muted small">(one time, for all connections)</span></div>
            {!setup ? (
              <div className="muted small">Checking…</div>
            ) : !apps.length ? (
              <div className="muted small">Neither the Claude desktop app nor Claude Code was found on this PC. Install one of them (claude.ai/download, or the “Claude Code” extension in VS Code), open it once, then reopen this window.</div>
            ) : (
              <>
                {connected.length > 0 && (
                  <div className="small">
                    <span className="ok-text">✓ Connected: {connected.join(', ')}</span>{' '}
                    <button className="link" onClick={() => change('disconnectClaude')} disabled={busy}>Remove</button>
                  </div>
                )}
                {setup.oldConnections > 0 && (
                  <div className="restart-note">
                    Claude still uses the old kind of entry, one for each connection ({setup.oldConnections}). They keep working, but Claude starts a helper program for every one of them.
                    One entry can replace them all.
                  </div>
                )}
                {todo && (
                  <div>
                    <button className="primary" onClick={() => change('connectClaude')} disabled={busy}>
                      {changing ? 'Working…' : setup.oldConnections > 0 ? (setup.oldConnections === 1 ? 'Replace the old entry' : `Replace the ${setup.oldConnections} entries with one`) : 'Connect Claude'}
                    </button>
                    <div className="muted small">For: {apps.join(', ')}. No password or token is stored there.</div>
                  </div>
                )}
                {justChanged && (
                  <div className="restart-note">
                    {setup.desktop.found && <div>Claude desktop app: <b>fully quit</b> it (right-click its icon near the clock → <b>Quit</b>) and open it again.</div>}
                    {setup.code.found && <div>Claude Code: start a <b>new</b> conversation.</div>}
                    {justChanged === 'connectClaude' && <div>You only need to do this once. Claude may ask again for permission to use Rowlight.</div>}
                  </div>
                )}
                {!todo && !justChanged && <div className="muted small">New connections need no setup: just click ✦ on them.</div>}
                {!setup.code.found && <div className="muted small">Claude Code was not found (VS Code extension or terminal). If you install it later, connect it here.</div>}
                {!setup.desktop.found && <div className="muted small">The Claude desktop app was not found. If you install it later, connect it here.</div>}
              </>
            )}
          </div>
        </div>

        {/* ---- Step 2: share ---- */}
        <div className="share-step">
          <div className="step-no">2</div>
          <div className="step-body">
            <b>Share this connection</b> <span className="muted small">(each time you want Claude to use it)</span>
            {!info && looksProd && (
              <div className="prod-share-warning">
                <b>⚠ “{conn.name}” looks like a production / DR connection.</b>
                <div>The rows Claude asks for (customer names, loan details, amounts…) are sent to Claude (Anthropic) and leave this PC.
                  Sharing is read-only and stops when you click Stop sharing, but check your company’s data policy before sharing real customer data.</div>
                <label className="check"><input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} /> I understand, share this connection</label>
              </div>
            )}
            <div className="share-toggle">
              {info ? (
                <>
                  <span className="ok-text">● Sharing is ON · {info.queries} AI request{info.queries === 1 ? '' : 's'}</span>
                  <button className="danger" disabled={busy} onClick={() => act(onStop)}>Stop sharing</button>
                </>
              ) : (
                <>
                  <span className="muted">○ Not shared</span>
                  <button className="primary" disabled={busy || (looksProd && !ack)} onClick={() => act(onStart)}
                    title={looksProd && !ack ? 'Tick the box above first' : undefined}>{busy ? 'Starting…' : 'Start sharing'}</button>
                </>
              )}
            </div>
          </div>
        </div>

        {/* ---- Step 3: ask ---- */}
        <div className="share-step">
          <div className="step-no">3</div>
          <div className="step-body">
            <b>Ask Claude</b> <span className="muted small">(desktop chat, VS Code, or terminal)</span>
            <div className="muted small">e.g. “Using {conn.name}, what is the first customer's name in the customer table?”</div>
          </div>
        </div>

        <ul className="share-facts small">
          <li><b>Always read-only</b> for Claude (even if writes are allowed in your tabs) · max <b>500 rows</b> · <b>{limitText(limit)}</b> per query (Settings).</li>
          <li>Every AI query is logged in History, marked “AI”. Sharing stops when you click Stop, disconnect, or close Rowlight.</li>
          <li>Claude in Chrome / claude.ai in a browser cannot reach Rowlight (it runs in the cloud). Use the desktop app.</li>
        </ul>

        <button className="link" onClick={() => setShowCode((v) => !v)}>{showCode ? '▾' : '▸'} Another MCP client? Show the raw HTTP command</button>
        {showCode && (
          info ? (
            <>
              <div className="cmd-box">
                <code>{info.command}</code>
                <CopyButton copy={info.command} />
              </div>
              <div className="muted small">The token in this command changes every time you share. Do not paste it into chats.</div>
            </>
          ) : <div className="muted small">Start sharing first to get the command.</div>
        )}

        {error && <pre className="status-box err">{error}</pre>}
        <div className="modal-actions">
          <span className="spacer" />
          <button className="primary" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}
