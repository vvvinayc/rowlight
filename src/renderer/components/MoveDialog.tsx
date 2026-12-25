// "Move to a new laptop": one file with connections, saved queries, open tabs and settings; export there, import here.

import React, { useState } from 'react';
import { api, errorText, unwrap } from '../api';
import { describeMove, type MoveData, type MoveSummary } from '../../shared/moveFile';

interface Props {
  connectionCount: number;
  /** Saved queries, open tabs and settings as they are now. */
  collect(): MoveData;
  /** After the connections were added: opens the tabs, adds the saved queries, applies the settings. */
  onImported(data: MoveData, idMap: Record<string, string>, useSettings: boolean): Promise<string>;
  onDone(msg: string): void;
  onClose(): void;
}

export function MoveDialog({ connectionCount, collect, onImported, onDone, onClose }: Props) {
  const [side, setSide] = useState<'export' | 'import'>(connectionCount ? 'export' : 'import');
  const [withPw, setWithPw] = useState(false);
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [file, setFile] = useState<{ filePath: string; sealed: boolean } | null>(null);
  const [summary, setSummary] = useState<MoveSummary | null>(null);
  const [useSettings, setUseSettings] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [now] = useState(collect);

  const work = async (fn: () => Promise<void>) => {
    setError('');
    setBusy(true);
    try { await fn(); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const change = (s: 'export' | 'import') => { setSide(s); setError(''); setPw(''); setPw2(''); setFile(null); setSummary(null); };

  const doExport = () => work(async () => {
    if (withPw && pw.length < 8) throw new Error('The passphrase must be at least 8 characters.');
    if (withPw && pw !== pw2) throw new Error('The two passphrases are different.');
    const path = await unwrap(api.move.export(collect(), withPw ? pw : null));
    if (path) onDone(`Exported to ${path}${withPw ? ' (encrypted with your passphrase)' : ' (without passwords)'}`);
  });
  const pick = () => work(async () => {
    const f = await unwrap(api.move.pick());
    if (!f) return;
    setPw('');
    setSummary(f.sealed ? null : await unwrap(api.move.open(f.filePath, null)));
    setFile(f);
  });
  const open = () => work(async () => { setSummary(await unwrap(api.move.open(file!.filePath, pw))); });
  const doImport = () => work(async () => {
    const r = await unwrap(api.move.apply(file!.filePath, file!.sealed ? pw : null));
    const rest = await onImported(summary!.data, r.idMap, useSettings);
    onDone(`Imported: ${r.imported.length} connection(s)${r.reused ? ` (${r.reused} already here)` : ''}, ${rest}`);
  });

  return (
    <div className="modal-backdrop">
      <form className="modal" style={{ width: 560 }} onKeyDown={(e) => { if (e.key === 'Escape' && !busy) onClose(); }}
        onSubmit={(e) => { e.preventDefault(); if (busy) return; if (side === 'export') doExport(); else if (summary) doImport(); else if (file) open(); else pick(); }}>
        <h3>Move to a new laptop</h3>
        <span className="seg move-side">
          <button type="button" className={side === 'export' ? 'active' : ''} onClick={() => change('export')}>1. Export on the old one</button>
          <button type="button" className={side === 'import' ? 'active' : ''} onClick={() => change('import')}>2. Import on the new one</button>
        </span>
        {side === 'export' ? (
          <div className="form">
            <p style={{ margin: 0 }}>One file with <b>{describeMove(connectionCount, now.saved.length, now.tabs.length)}</b> and your settings. History is not in it.</p>
            <label className="check">
              <input type="checkbox" checked={withPw} onChange={(e) => setWithPw(e.target.checked)} /> Include saved passwords, and lock the whole file with a passphrase
            </label>
            {withPw ? (
              <>
                <div className="row2">
                  <label className="grow">Passphrase (min. 8 characters)<input type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoFocus /></label>
                  <label className="grow">Repeat passphrase<input type="password" value={pw2} onChange={(e) => setPw2(e.target.value)} /></label>
                </div>
                <p className="muted small" style={{ margin: 0 }}>Without the passphrase nobody can open the file, you neither. Do not send both together.</p>
              </>
            ) : (
              <p className="muted small" style={{ margin: 0 }}>No passwords: you type them again on the new laptop. Server names and your SQL can be read in the file, so do not share it, and delete it afterwards.</p>
            )}
          </div>
        ) : (
          <div className="form">
            {!file && <p style={{ margin: 0 }}>Copy the exported file to this computer, then choose it. Nothing you have here is removed or replaced.</p>}
            {file && <p className="muted small" style={{ margin: 0, overflowWrap: 'anywhere' }}>{file.filePath}</p>}
            {file?.sealed && !summary && (
              <label>Passphrase of the file<input type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoFocus /></label>
            )}
            {summary && (
              <>
                <p style={{ margin: 0 }}>In the file: <b>{describeMove(summary.connections.length, summary.data.saved.length, summary.data.tabs.length)}</b>{summary.passwords ? ', with passwords.' : ', without passwords.'}</p>
                <ul className="small move-names">{summary.connections.map((n, i) => <li key={i}>{n}</li>)}</ul>
                <label className="check"><input type="checkbox" checked={useSettings} onChange={(e) => setUseSettings(e.target.checked)} /> Also use its settings and theme</label>
                <p className="muted small" style={{ margin: 0 }}>What is here already is not added twice.{summary.passwords ? '' : ' Passwords: ✎ Edit each connection and type them once.'} SSH key files are not in the file: copy them yourself and check their path.</p>
              </>
            )}
          </div>
        )}
        {error && <pre className="status-box err">{error}</pre>}
        <div className="modal-actions">
          {side === 'import' && file && <button type="button" onClick={pick} disabled={busy}>Other file…</button>}
          <span className="spacer" />
          <button type="button" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" className="primary" disabled={busy || (side === 'import' && !!file && !summary && !pw)}>
            {side === 'export' ? 'Export…' : summary ? 'Import' : file ? 'Open' : 'Choose file…'}</button>
        </div>
      </form>
    </div>
  );
}
