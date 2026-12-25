// "Move to a new laptop": one file with the connections, SSH profiles, saved queries, open tabs and settings.
// Without a passphrase it has no passwords and is plain JSON. With one, passwords are included and the whole file is
// encrypted (scrypt + AES-256-GCM), because the SQL in it can hold customer data too.

import { BrowserWindow, dialog } from 'electron';
import fs from 'node:fs';
import { cleanMoveData, type MoveData, type MoveSummary } from '../shared/moveFile';
import { addConnections, collectConnections, seal, unseal, type ConnectionBundle, type Sealed } from './connTransfer';
import * as store from './store';
import type { Secrets } from '../shared/types';

const FORMAT = 'rowlight-move';
const MAX_SIZE = 200 * 1024 * 1024;

interface Content extends ConnectionBundle { secrets?: Record<string, Secrets>; data: MoveData }
interface MoveFile { format: string; version: 1; exportedAt: string; content?: Content; sealed?: Sealed }

export async function exportMove(win: BrowserWindow, data: unknown, passphrase: string | null): Promise<string | null> {
  if (passphrase !== null && passphrase.length < 8) throw new Error('The passphrase must be at least 8 characters.');
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    title: 'Move to a new laptop: save the file',
    defaultPath: `rowlight-move-${new Date().toISOString().slice(0, 10)}.json`,
    filters: [{ name: 'Rowlight move file (JSON)', extensions: ['json'] }],
  });
  if (canceled || !filePath) return null;
  const { bundle, secrets } = await collectConnections(store.listConnections(), passphrase !== null, true);
  const content: Content = { ...bundle, data: cleanMoveData(data) };
  const out: MoveFile = { format: FORMAT, version: 1, exportedAt: new Date().toISOString() };
  if (passphrase === null) out.content = content;
  else out.sealed = seal(JSON.stringify({ ...content, secrets }), passphrase);
  fs.writeFileSync(filePath, JSON.stringify(out, null, 2), 'utf8');
  return filePath;
}

function parse(filePath: string): MoveFile {
  if (fs.statSync(filePath).size > MAX_SIZE) throw new Error('The file is too large to be a Rowlight move file.');
  let v: any;
  try { v = JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '')); } catch { throw new Error('This file is not a Rowlight move file (not valid JSON).'); }
  if (v?.format !== FORMAT || (!v.content && !v.sealed)) {
    throw new Error('This is not a “Move to a new laptop” file.\nFor a connections file use Import connections; for a saved-queries file use Import in Saved queries.');
  }
  return v as MoveFile;
}

function read(filePath: string, passphrase: string | null): Content {
  const f = parse(filePath);
  let c: any = f.content;
  if (f.sealed) {
    if (!passphrase) throw new Error('This file needs its passphrase.');
    c = JSON.parse(unseal(f.sealed, passphrase));
  }
  return {
    connections: Array.isArray(c?.connections) ? c.connections : [],
    sshProfiles: Array.isArray(c?.sshProfiles) ? c.sshProfiles : [],
    secrets: c?.secrets && typeof c.secrets === 'object' ? c.secrets : {},
    data: cleanMoveData(c?.data),
  };
}

/** Step 1: pick the file. */
export async function pickMove(win: BrowserWindow): Promise<{ filePath: string; sealed: boolean } | null> {
  const { canceled, filePaths } = await dialog.showOpenDialog(win, {
    title: 'Import what you exported on the other computer',
    filters: [{ name: 'Rowlight move file (JSON)', extensions: ['json'] }],
    properties: ['openFile'],
  });
  if (canceled || !filePaths[0]) return null;
  return { filePath: filePaths[0], sealed: !!parse(filePaths[0]).sealed };
}

/** Step 2: what is in it (after the passphrase). Changes nothing. */
export function openMove(filePath: string, passphrase: string | null): MoveSummary {
  const c = read(filePath, passphrase);
  return { connections: c.connections.map((x) => String(x?.name ?? '(unnamed)')), passwords: Object.keys(c.secrets ?? {}).length > 0, data: c.data };
}

/** Step 3: adds the connections. The window adds the rest (tabs, saved queries, settings) with the returned ids. */
export async function applyMove(filePath: string, passphrase: string | null) {
  const c = read(filePath, passphrase);
  return addConnections(c, c.secrets ?? {}, true);
}
