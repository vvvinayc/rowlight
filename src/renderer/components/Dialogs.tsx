// Small modal dialogs: password prompt, SSH keyboard-interactive prompt, settings, confirm.

import React, { useState } from 'react';
import type { ConnectionConfig, Secrets, Settings, SshPromptRequest, UpdateMode, UpdateStatus, SmartSettings } from '../../shared/types';
import { SMART_KEYS, SMART_LABELS } from '../../shared/defaults';
import { CLAUDE_LIMITS, cleanClaudeLimit, limitText } from '../../shared/claudeLimit';
import { smartFrom } from '../smart';
import { api, unwrap } from '../api';
import { isWindows } from '../platform';
import { useEffect } from 'react';
import type { ThemePref } from '../theme';

/** What the prompt must ask for (the rest is saved). */
export interface PromptNeeds {
  db: boolean;
  /** SSH settings in use (the profile's when the connection uses one), or null when no SSH secret is needed. */
  ssh: { auth: 'password' | 'key'; user: string; host: string; profileName?: string } | null;
}

export function PasswordPrompt({ conn, needs, onSubmit, onCancel }: { conn: ConnectionConfig; needs: PromptNeeds; onSubmit(s: Secrets): void; onCancel(): void }) {
  const [s, setS] = useState<Secrets>({});
  const sshPw = needs.ssh?.auth === 'password';
  const sshKey = needs.ssh?.auth === 'key';
  return (
    <div className="modal-backdrop">
      <form className="modal" onSubmit={(e) => { e.preventDefault(); onSubmit(s); }}>
        <h3>Connect to {conn.name}</h3>
        <div className="form">
          {sshPw && (
            <label>SSH password for {needs.ssh!.user}@{needs.ssh!.host}{needs.ssh!.profileName ? ` (profile “${needs.ssh!.profileName}”)` : ''}
              <input type="password" autoFocus value={s.sshPassword ?? ''} onChange={(e) => setS({ ...s, sshPassword: e.target.value })} />
            </label>
          )}
          {sshKey && (
            <label>SSH key passphrase (leave empty if none)
              <input type="password" autoFocus value={s.sshPassphrase ?? ''} onChange={(e) => setS({ ...s, sshPassphrase: e.target.value })} />
            </label>
          )}
          {needs.db && (
            <label>DB password for {conn.user}
              <input type="password" autoFocus={!needs.ssh} value={s.dbPassword ?? ''} onChange={(e) => setS({ ...s, dbPassword: e.target.value })} />
            </label>
          )}
        </div>
        <div className="modal-actions">
          <span className="spacer" />
          <button type="button" onClick={onCancel}>Cancel</button>
          <button type="submit" className="primary">Connect</button>
        </div>
      </form>
    </div>
  );
}

export function SshPromptDialog({ req, onAnswer }: { req: SshPromptRequest; onAnswer(a: string[] | null): void }) {
  const [answers, setAnswers] = useState<string[]>(() => req.prompts.map(() => ''));
  return (
    <div className="modal-backdrop">
      <form className="modal" onSubmit={(e) => { e.preventDefault(); onAnswer(answers); }}>
        <h3>SSH verification – {req.connectionName}</h3>
        {req.instructions && <p className="muted">{req.instructions}</p>}
        <div className="form">
          {req.prompts.map((p, i) => (
            <label key={i}>{p.prompt}
              <input type={p.echo ? 'text' : 'password'} autoFocus={i === 0} value={answers[i]}
                onChange={(e) => setAnswers(answers.map((a, j) => (j === i ? e.target.value : a)))} />
            </label>
          ))}
        </div>
        <div className="modal-actions">
          <span className="spacer" />
          <button type="button" onClick={() => onAnswer(null)}>Cancel</button>
          <button type="submit" className="primary">Send</button>
        </div>
      </form>
    </div>
  );
}

export function SettingsDialog({ settings, theme, onTheme, onSave, onCancel }:
  { settings: Settings; theme: ThemePref; onTheme(t: ThemePref): void; onSave(s: Settings): void; onCancel(): void }) {
  const [limit, setLimit] = useState(String(settings.selectLimit));
  const [mode, setMode] = useState<UpdateMode>(settings.autoUpdate ?? 'auto');
  const [tabGroups, setTabGroups] = useState(settings.tabGroups !== false);
  const [copyTable, setCopyTable] = useState(settings.copyTable !== false);
  const [keepClosed, setKeepClosed] = useState(settings.keepClosedTabs !== false);
  const [claudeLimit, setClaudeLimit] = useState(cleanClaudeLimit(settings.claudeLimit));
  const [smartOn, setSmartOn] = useState<SmartSettings>(() => smartFrom(settings));
  const allOff = SMART_KEYS.every((k) => !smartOn[k]);
  const setAll = (v: boolean) => setSmartOn(Object.fromEntries(SMART_KEYS.map((k) => [k, v])) as unknown as SmartSettings);
  const [version, setVersion] = useState('');
  const [upd, setUpd] = useState<UpdateStatus | null>(null);
  useEffect(() => {
    unwrap(api.appVersion()).then(setVersion).catch(() => {});
    unwrap(api.update.status()).then(setUpd).catch(() => {});
    return api.on('update:status', setUpd);
  }, []);
  const updText = !upd ? '' : {
    idle: '', checking: 'Checking…', 'up-to-date': '✓ You have the latest version.',
    available: `Version ${upd.version} is available.`, downloading: `Downloading ${upd.version ?? ''}… ${upd.percent ?? 0}%`,
    downloaded: `Version ${upd.version} is ready: restart to install.`, error: upd.error ?? 'Update check failed.',
  }[upd.state];
  return (
    <div className="modal-backdrop">
      <form className="modal" onSubmit={(e) => { e.preventDefault(); onSave({ selectLimit: Number(limit) || 0, autoUpdate: mode, tabGroups, copyTable, keepClosedTabs: keepClosed, claudeLimit, smart: smartOn }); }}>
        <h3>Settings</h3>
        <div className="form">
          <label>Theme
            <select value={theme} onChange={(e) => onTheme(e.target.value as ThemePref)}>
              <option value="system">{isWindows ? 'System (follow Windows)' : 'System (follow the computer)'}</option>
              <option value="light">Light</option>
              <option value="dark">Dark</option>
            </select>
          </label>
          <label>Auto-LIMIT for SELECT without LIMIT/TOP (0 = off)
            <input type="number" min={0} value={limit} onChange={(e) => setLimit(e.target.value)} autoFocus />
          </label>
          <p className="muted small">MySQL: “LIMIT n” is appended. SQL Server: “SET ROWCOUNT n” is used for read-only batches without TOP.</p>
          <label className="check" title="Off: all tabs in one row, each with its connection in front">
            <input type="checkbox" checked={tabGroups} onChange={(e) => setTabGroups(e.target.checked)} />
            <span>Connections above the tabs <span className="muted small">— with two or more connections; below are only the tabs of the open one</span></span>
          </label>
          <label className="check" title="Off: only tab-separated text, without borders">
            <input type="checkbox" checked={copyTable} onChange={(e) => setCopyTable(e.target.checked)} />
            <span>Copy cells as a table with borders <span className="muted small">— for Excel, Teams and Outlook; editors still get plain text</span></span>
          </label>
          <label className="check" title="Off: the SQL of a closed tab is gone, and the kept ones are deleted now">
            <input type="checkbox" checked={keepClosed} onChange={(e) => setKeepClosed(e.target.checked)} />
            <span>Keep closed tabs for a while <span className="muted small">— Ctrl+Shift+T brings back the last 20</span></span>
          </label>
          <label title="A longer one is cancelled in the database. Your own queries have no limit.">Time limit for Claude's queries
            <select value={claudeLimit} onChange={(e) => setClaudeLimit(Number(e.target.value))}>
              {CLAUDE_LIMITS.map((s) => <option key={s} value={s}>{limitText(s)}</option>)}
            </select>
          </label>
          <label>Updates {version && <span className="muted">(installed: {version})</span>}
            <select value={mode} onChange={(e) => setMode(e.target.value as UpdateMode)}>
              <option value="auto">Download new versions automatically (install on restart)</option>
              <option value="notify">Tell me when a new version is available</option>
              <option value="off">Don't check automatically</option>
            </select>
          </label>
          <fieldset className="smart-box">
            <legend>Smart features <span className="muted small">(work offline, no AI)</span></legend>
            {SMART_KEYS.map((k) => (
              <label key={k} className="check" title={SMART_LABELS[k][1]}>
                <input type="checkbox" checked={smartOn[k]} onChange={(e) => setSmartOn({ ...smartOn, [k]: e.target.checked })} />
                <span>{SMART_LABELS[k][0]} <span className="muted small">— {SMART_LABELS[k][1]}</span></span>
              </label>
            ))}
            <div className="smart-all">
              <button type="button" onClick={() => setAll(allOff)}>{allOff ? 'All on' : 'All off'}</button>
            </div>
          </fieldset>
          <div className="update-row">
            <button type="button" onClick={() => api.update.check()} disabled={upd?.state === 'checking' || upd?.state === 'downloading'}>Check for updates now</button>
            <button type="button" className="link" onClick={() => api.update.openReleases()}>Release notes</button>
            <span className={'small ' + (upd?.state === 'error' ? 'msg-err' : 'muted')}>{updText}</span>
          </div>
        </div>
        <div className="modal-actions">
          <span className="spacer" />
          <button type="button" onClick={onCancel}>Cancel</button>
          <button type="submit" className="primary">Save</button>
        </div>
      </form>
    </div>
  );
}

export function ConfirmDialog({ title, text, danger, okText, onOk, onCancel, alertOnly }:
  { title: string; text: string; danger?: boolean; okText?: string; onOk(): void; onCancel(): void; alertOnly?: boolean }) {
  return (
    <div className="modal-backdrop">
      <div className="modal">
        <h3>{title}</h3>
        <p style={{ whiteSpace: 'pre-wrap' }}>{text}</p>
        <div className="modal-actions">
          <span className="spacer" />
          {!alertOnly && <button onClick={onCancel} autoFocus>Cancel</button>}
          <button className={danger ? 'danger' : 'primary'} onClick={onOk} autoFocus={alertOnly}>{okText ?? 'OK'}</button>
        </div>
      </div>
    </div>
  );
}
