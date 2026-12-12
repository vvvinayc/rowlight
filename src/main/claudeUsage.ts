// How often Claude used each shared connection: queries run, look-ups (table lists, columns) and failures, per day.
// Only counts and times are stored here, never SQL (the queries themselves are in the encrypted history).

import { app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import type { ClaudeUsage } from '../shared/types';
import * as store from './store';

const KEEP_DAYS = 90;
const file = () => path.join(app.getPath('userData'), 'claude-usage.json');

let cache: Record<string, ClaudeUsage> | null = null;

/** Local date as YYYY-MM-DD. */
export function dayKey(t: number): string {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function write() {
  const tmp = file() + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(cache, null, 2), 'utf8');
  fs.renameSync(tmp, file());
}

export function claudeUsage(): Record<string, ClaudeUsage> {
  if (cache) return cache;
  try { cache = JSON.parse(fs.readFileSync(file(), 'utf8')) as Record<string, ClaudeUsage>; return cache; } catch { /* first time */ }
  // Start from the queries already in the history (marked "AI"); look-ups were not recorded before.
  cache = {};
  for (const c of store.listConnections()) {
    for (const h of store.getHistory(c.id)) if (h.source === 'ai') count(c.id, true, h.ok, h.ts);
  }
  try { write(); } catch { /* counts only */ }
  return cache;
}

function count(id: string, isQuery: boolean, ok: boolean, ts: number) {
  const u = (cache![id] ??= { queries: 0, lookups: 0, failed: 0, days: {} });
  if (isQuery) {
    u.queries++;
    if (!ok) u.failed++;
    const d = dayKey(ts);
    u.days[d] = (u.days[d] ?? 0) + 1;
    for (const old of Object.keys(u.days).sort().slice(0, -KEEP_DAYS)) delete u.days[old];
  } else u.lookups++;
  u.last = Math.max(u.last ?? 0, ts);
}

export function addClaudeUse(id: string, tool: string, ok: boolean): void {
  try { claudeUsage(); count(id, tool === 'query', ok, Date.now()); write(); } catch { /* counting must never break a query */ }
}

export function forgetClaudeUse(id: string): void {
  try { claudeUsage(); delete cache![id]; write(); } catch { /* ignore */ }
}
