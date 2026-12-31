// "Move to a new laptop": what the window puts in the file next to the connections, and what it accepts back.
// Pure, unit tested. The connections, passwords and encryption are in main/moveFile.ts.

import type { SavedLike } from './savedTransfer';
import type { Settings } from './types';

export interface MoveTab { connId: string; title: string; sql: string; named?: 'user' | 'auto' }

/** The window's part of the file. */
export interface MoveData {
  saved: Omit<SavedLike, 'id'>[];
  tabs: MoveTab[];
  settings: Partial<Settings>;
  theme?: 'system' | 'light' | 'dark';
}

export interface MoveSummary {
  connections: string[];
  passwords: boolean;
  data: MoveData;
}

/** Only known fields with the right types (the file can come from anywhere). Settings are cleaned when they are saved. */
export function cleanMoveData(v: any): MoveData {
  const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? x : 0);
  const list = (x: unknown): any[] => (Array.isArray(x) ? x.slice(0, 10_000) : []);
  const s = v?.settings && typeof v.settings === 'object' && !Array.isArray(v.settings) ? v.settings : {};
  const settings: Partial<Settings> = {};
  // Zoom stays as it is here: the screen is another one.
  for (const k of ['selectLimit', 'autoUpdate', 'tabGroups', 'copyTable', 'keepClosedTabs', 'claudeLimit', 'smart'] as const) if (s[k] !== undefined && s[k] !== null) (settings as any)[k] = s[k];
  return {
    saved: list(v?.saved)
      .filter((q) => typeof q?.name === 'string' && q.name.trim() && typeof q.sql === 'string' && q.sql.trim())
      .map((q) => ({ name: q.name.trim().slice(0, 200), sql: q.sql, connName: typeof q.connName === 'string' ? q.connName.slice(0, 200) : undefined, created: num(q.created), used: num(q.used), uses: Math.floor(num(q.uses)) })),
    tabs: list(v?.tabs)
      .filter((t) => typeof t?.connId === 'string' && typeof t.sql === 'string' && t.sql.trim())
      .map((t) => ({ connId: t.connId, sql: t.sql, title: typeof t.title === 'string' && t.title.trim() ? t.title.slice(0, 200) : 'SQL', named: t.named === 'user' || t.named === 'auto' ? t.named : undefined })),
    settings,
    theme: v?.theme === 'system' || v?.theme === 'light' || v?.theme === 'dark' ? v.theme : undefined,
  };
}

/** The tabs to open here: on this computer's connections, without the ones that are open already. */
export function tabsToOpen(tabs: MoveTab[], idMap: Record<string, string>, open: { connId: string; sql: string }[]): MoveTab[] {
  return tabs
    .filter((t) => Object.hasOwn(idMap, t.connId))
    .map((t) => ({ ...t, connId: idMap[t.connId] }))
    .filter((t) => !open.some((o) => o.connId === t.connId && o.sql === t.sql));
}

const count = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;
export const describeMove = (connections: number, saved: number, tabs: number) =>
  [count(connections, 'connection'), count(saved, 'saved query', 'saved queries'), count(tabs, 'open tab')].join(', ');
