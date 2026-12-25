// Tabs closed lately, for "Reopen closed tab" (Ctrl+Shift+T). Pure, unit tested.

export interface ClosedTab {
  connId: string;
  title: string;
  sql: string;
  filePath?: string;
  /** Text of the .sql file when it was last saved, so unsaved changes still show as unsaved. */
  savedSql?: string;
  named?: 'user' | 'auto';
  savedId?: string;
  /** Position among the open tabs when it was closed. */
  index: number;
}

export const MAX_CLOSED = 20;
const MAX_CHARS = 5_000_000;

/** Adds closed tabs (the last one is reopened first); empty tabs are not worth keeping. */
export function addClosed(list: ClosedTab[], closed: ClosedTab[]): ClosedTab[] {
  const all = [...list, ...closed.filter((t) => t.sql.trim() || t.filePath)].slice(-MAX_CLOSED);
  let chars = all.reduce((n, t) => n + t.sql.length + (t.savedSql?.length ?? 0), 0);
  while (all.length > 1 && chars > MAX_CHARS) { const old = all.shift()!; chars -= old.sql.length + (old.savedSql?.length ?? 0); }
  return all;
}

/** Tabs of deleted connections are dropped: there is nothing to run them on. */
export const forConnections = (list: ClosedTab[], ids: string[]) => list.filter((t) => ids.includes(t.connId));

/** The stored list; anything odd in it is left out. */
export function readClosed(text: string | null): ClosedTab[] {
  try {
    const v = JSON.parse(text ?? '[]');
    return Array.isArray(v) ? v.filter((t) => typeof t?.connId === 'string' && typeof t.sql === 'string' && typeof t.title === 'string').map((t) => ({ ...t, index: Number(t.index) || 0 })) : [];
  } catch { return []; }
}
