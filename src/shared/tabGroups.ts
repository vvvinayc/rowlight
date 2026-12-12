// Query tabs grouped by connection: one group per connection, in the order the connections were first opened.

interface TabLike { id: string; connId: string; title: string }

export interface TabGroup<T extends TabLike> { connId: string; tabs: T[] }

export function groupTabs<T extends TabLike>(tabs: T[]): TabGroup<T>[] {
  const map = new Map<string, T[]>();
  for (const t of tabs) {
    const list = map.get(t.connId);
    if (list) list.push(t); else map.set(t.connId, [t]);
  }
  return [...map].map(([connId, list]) => ({ connId, tabs: list }));
}

/** Ctrl+Tab: the next (dir 1) / previous (-1) tab of the same connection, around the end. */
export function nextTab<T extends TabLike>(tabs: T[], activeId: string | null, dir: 1 | -1): T | undefined {
  const cur = tabs.find((t) => t.id === activeId);
  if (!cur) return tabs[0];
  const own = tabs.filter((t) => t.connId === cur.connId);
  return own[(own.indexOf(cur) + dir + own.length) % own.length];
}

/** Ctrl+Alt+→ / ←: the next / previous connection that has tabs; its tab used last. */
export function nextConnectionTab<T extends TabLike>(tabs: T[], activeId: string | null, dir: 1 | -1, lastUsed: Record<string, string>): T | undefined {
  const groups = groupTabs(tabs);
  const at = groups.findIndex((g) => g.tabs.some((t) => t.id === activeId));
  if (at < 0) return tabs[0];
  const g = groups[(at + dir + groups.length) % groups.length];
  return g.tabs.find((t) => t.id === lastUsed[g.connId]) ?? g.tabs[g.tabs.length - 1];
}

/** The tab to show after closing one: its right neighbour in the same connection, else the left one, else the nearest group. */
export function tabAfterClose<T extends TabLike>(tabs: T[], closedId: string): T | undefined {
  const groups = groupTabs(tabs);
  const gi = groups.findIndex((g) => g.tabs.some((t) => t.id === closedId));
  if (gi < 0) return tabs[0];
  const own = groups[gi].tabs;
  const i = own.findIndex((t) => t.id === closedId);
  return own[i + 1] ?? own[i - 1] ?? groups[gi + 1]?.tabs[0] ?? groups[gi - 1]?.tabs.at(-1);
}

/** Inside its group a tab does not repeat the connection: "Prod UAT KGFS 2" → "SQL 2". */
export function titleInGroup(title: string, connName: string): string {
  const m = title.startsWith(connName) ? /^\s*(\d*)$/.exec(title.slice(connName.length)) : null;
  return m ? `SQL ${m[1]}`.trim() : title;
}
