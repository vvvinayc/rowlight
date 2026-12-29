// One Rowlight helper (bridge) for all connections: which shared connection a request is for,
// and which entries of a Claude config are ours. Pure, unit tested.

export interface ShareEntry { url: string; token: string; name: string }
export interface McpEntry { command: string; args: string[]; env?: Record<string, string> }

/** Name of the one Rowlight entry in Claude's settings. */
export const ONE_NAME = 'rowlight';
export const ONE_FLAG = '--all-connections';

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The shared connections as Claude sees them; the id is added when two have the same name. */
export function shareNames(shares: Record<string, ShareEntry>): string[] {
  const all = Object.entries(shares);
  return all.map(([id, s]) => (all.some(([other, o]) => other !== id && same(o.name, s.name)) ? `${s.name} (id ${id})` : s.name));
}

/**
 * The share a request is for. Never a guess: a name that does not fit is an error, also when only one
 * connection is shared. Without a name only a single share is taken.
 */
export function pickShare(shares: Record<string, ShareEntry>, asked: unknown): { share: ShareEntry } | { error: string } {
  const all = Object.entries(shares);
  if (!all.length) {
    return { error: 'Rowlight is not sharing any connection right now. Ask the user to open Rowlight and click ✦ on the connection to share it. Then try again.' };
  }
  const list = shareNames(shares).map((n) => `- ${n}`).join('\n');
  const name = asked === undefined || asked === null ? '' : String(asked).trim();
  if (!name) {
    if (all.length === 1) return { share: all[0][1] };
    return { error: `Several connections are shared. Say which one in "connection" (ask the user if it is not clear):\n${list}` };
  }
  const byId = all.find(([id]) => id === name || name.endsWith(`(id ${id})`));
  if (byId) return { share: byId[1] };
  const hits = all.filter(([, s]) => same(s.name, name));
  if (hits.length === 1) return { share: hits[0][1] };
  if (hits.length > 1) return { error: `More than one shared connection is called "${name}". Use the id as "connection":\n${list}` };
  return { error: `"${name}" is not shared in Rowlight right now. Ask the user to click ✦ on it in Rowlight. Shared now:\n${list}` };
}

const sameFile = (a: unknown, b: string) => typeof a === 'string' && a.replace(/\\/g, '/').toLowerCase() === b.replace(/\\/g, '/').toLowerCase();

/** Is this config entry a helper of this Rowlight (the same shares file)? 'one' = for all connections, else the connection id. */
export function ourEntry(e: unknown, sharesFile: string): 'one' | { id: string } | undefined {
  const args = (e as McpEntry | undefined)?.args;
  if (!Array.isArray(args)) return undefined;
  const after = (flag: string) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
  if (!sameFile(after('--shares'), sharesFile)) return undefined;
  if (args.includes(ONE_FLAG)) return 'one';
  const id = after('--connection');
  return id ? { id } : undefined;
}

/**
 * An entry of ours that starts an older or moved Rowlight, pointed at the current one (its kind stays as it is).
 * undefined: not ours, or already right. An entry with another shares file counts when its connection is one of `ids`.
 */
export function relinked(e: McpEntry | undefined, now: { command: string; script: string; sharesFile: string }, ids: ReadonlySet<string>): McpEntry | undefined {
  if (!e || !Array.isArray(e.args)) return undefined;
  const at = e.args.indexOf('--connection');
  if (ourEntry(e, now.sharesFile) === undefined && !(at >= 0 && ids.has(e.args[at + 1]))) return undefined;
  const args = [now.script, ...e.args.slice(1)];
  const shares = args.indexOf('--shares');
  if (shares >= 0) args[shares + 1] = now.sharesFile; else args.push('--shares', now.sharesFile);
  if (e.command === now.command && args.length === e.args.length && args.every((a, i) => a === e.args[i])) return undefined;
  return { ...e, command: now.command, args, env: { ...e.env, ELECTRON_RUN_AS_NODE: '1' } };
}

export interface EntriesState {
  /** Names of the entries: the one for all, and the old ones (connection id → name). */
  one?: string;
  old: Record<string, string[]>;
}

export function findEntries(servers: Record<string, unknown> | undefined, sharesFile: string): EntriesState {
  const out: EntriesState = { old: {} };
  for (const [name, e] of Object.entries(servers ?? {})) {
    const o = ourEntry(e, sharesFile);
    if (o === 'one') out.one ??= name;
    else if (o) (out.old[o.id] ??= []).push(name);
  }
  return out;
}

/** The name for the one entry: "rowlight", unless another program already uses it. */
export function oneName(servers: Record<string, unknown> | undefined, sharesFile: string): string {
  let name = ONE_NAME;
  for (let i = 2; servers?.[name] && ourEntry(servers[name], sharesFile) === undefined; i++) name = `${ONE_NAME}-${i}`;
  return name;
}

/** What step 1 of the Share dialog shows. */
export interface ClaudeAppState {
  found: boolean;
  /** The one entry for all connections is there. */
  connected: boolean;
  /** Old entries, one per connection. */
  old: number;
  /** Claude can reach this connection, by either kind of entry. */
  ready: boolean;
}

export interface ClaudeSetup {
  desktop: ClaudeAppState;
  code: ClaudeAppState;
  /** Connections that still have an old entry of their own. */
  oldConnections: number;
  /** What could not be changed, one text per app. */
  errors: string[];
}
