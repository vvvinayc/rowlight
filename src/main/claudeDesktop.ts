// Connects Rowlight shares to the Claude desktop app.
//
// 1. mcp-shares.json (in Rowlight's data folder) holds the address + token of each RUNNING share.
//    The bridge (src/bridge/bridge.ts) reads it on every tool call. Entries are removed when sharing stops.
// 2. "Connect Claude" writes one entry for all connections into claude_desktop_config.json, which
//    starts the bridge. The entry contains no token, so it never has to change.
//    (Up to 0.17.11 there was one entry per connection; those keep working until they are replaced.)

import { app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { findEntries, ONE_FLAG, oneName, relinked, type ClaudeAppState, type McpEntry, type ShareEntry } from '../shared/claudeShares';

const CONFIG_FILE = 'claude_desktop_config.json';

// ---------- running shares ----------

export function sharesFilePath(): string {
  return path.join(app.getPath('userData'), 'mcp-shares.json');
}

function readShares(): Record<string, ShareEntry> {
  try {
    return JSON.parse(fs.readFileSync(sharesFilePath(), 'utf8'));
  } catch {
    return {};
  }
}

function writeShares(all: Record<string, unknown>) {
  fs.mkdirSync(path.dirname(sharesFilePath()), { recursive: true });
  const tmp = sharesFilePath() + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(all, null, 2), 'utf8');
  fs.renameSync(tmp, sharesFilePath());
}

export function publishShare(connectionId: string, entry: ShareEntry) {
  writeShares({ ...readShares(), [connectionId]: entry });
}

export function unpublishShare(connectionId: string) {
  const all = readShares();
  if (!(connectionId in all)) return;
  delete all[connectionId];
  writeShares(all);
}

/** On start-up nothing is shared yet; drop entries left by a crash. */
export function clearShares() {
  try { writeShares({}); } catch { /* ignore */ }
}

// ---------- Claude Desktop config ----------

/**
 * Folders where Claude Desktop reads claude_desktop_config.json:
 * the normal install (%APPDATA%\Claude) and the Microsoft Store install, which keeps its
 * AppData in %LOCALAPPDATA%\Packages\Claude_<id>\LocalCache\Roaming\Claude.
 */
export function claudeConfigDirs(): string[] {
  if (process.env.LITESQL_CLAUDE_CONFIG_DIRS) return process.env.LITESQL_CLAUDE_CONFIG_DIRS.split(';').filter(Boolean);
  const dirs: string[] = [];
  // Current Microsoft Store builds keep their real settings in %LOCALAPPDATA%\Claude-Data\claude_<id>\.
  // This is the one Claude Desktop actually reads, so it goes first.
  const local = process.env.LOCALAPPDATA; // Windows only
  const dataRoot = path.join(local ?? '', 'Claude-Data');
  if (local) try {
    for (const d of fs.readdirSync(dataRoot)) {
      const dir = path.join(dataRoot, d);
      if (fs.existsSync(path.join(dir, CONFIG_FILE))) dirs.push(dir);
    }
  } catch { /* not this kind of install */ }
  const roaming = path.join(app.getPath('appData'), 'Claude');
  if (fs.existsSync(roaming)) dirs.push(roaming);
  const packages = path.join(local ?? '', 'Packages');
  if (local) try {
    for (const d of fs.readdirSync(packages)) {
      if (/^Claude_/i.test(d)) dirs.push(path.join(packages, d, 'LocalCache', 'Roaming', 'Claude'));
    }
  } catch { /* no Store apps */ }
  return dirs;
}

function bridgeScriptPath(): string {
  // In the installed app the bridge is unpacked next to app.asar so a plain Node process can run it.
  const inApp = path.join(__dirname, '..', 'bridge', 'bridge.js').replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
  if (!appImage()) return inApp;
  // A Linux AppImage is mounted in a new folder at every start: keep a copy where the path stays the same.
  const fixed = path.join(app.getPath('userData'), 'bridge.js');
  try {
    const code = fs.readFileSync(inApp);
    if (!fs.existsSync(fixed) || !fs.readFileSync(fixed).equals(code)) fs.writeFileSync(fixed, code);
  } catch { /* keep the copy from the last start */ }
  return fixed;
}

/** The .AppImage file itself when running as one (Linux). */
const appImage = () => (process.platform === 'linux' ? process.env.APPIMAGE : undefined);

/** The program Claude starts for the bridge. */
export const bridgeCommand = () => appImage() ?? process.execPath;

/** How to start the one bridge for all connections (Claude Desktop and Claude Code). No token inside. */
export function bridgeEntry(): McpEntry {
  return {
    command: bridgeCommand(),
    // --no-sandbox at the end: the bridge ignores it, and it stops the AppImage launcher from putting the same
    // switch in front of the script, where the Node mode would refuse it.
    args: [bridgeScriptPath(), ONE_FLAG, '--shares', sharesFilePath(), ...(appImage() ? ['--no-sandbox'] : [])],
    env: { ELECTRON_RUN_AS_NODE: '1' },
  };
}

/** Does this entry start the bridge of the program that runs now (not of a folder it was moved from)? */
export const isCurrent = (e: McpEntry | undefined) => !!e && e.command === bridgeCommand() && e.args[0] === bridgeScriptPath();

function readConfig(file: string): { mcpServers?: Record<string, McpEntry>; [k: string]: unknown } {
  if (!fs.existsSync(file)) return {};
  const text = fs.readFileSync(file, 'utf8');
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`Claude Desktop's config file is not valid JSON, so Rowlight did not change it:\n${file}\nFix or delete it, then try again.`);
  }
}

/** Entries in Claude Desktop's settings, and whether Claude can reach this connection with them. */
export function desktopState(connectionId: string): ClaudeAppState & { oldIds: string[] } {
  const dirs = claudeConfigDirs();
  const none = { found: dirs.length > 0, connected: false, old: 0, ready: false, oldIds: [] as string[] };
  if (!dirs.length) return none;
  try {
    // Only the first (preferred) config counts: an entry in an old/unused location does not help.
    return { found: true, ...appState(readConfig(path.join(dirs[0], CONFIG_FILE)).mcpServers, connectionId) };
  } catch { return none; } // unreadable: treat as not connected
}

/** The same check for the server list of Claude Desktop and of Claude Code. */
export function appState(servers: Record<string, McpEntry> | undefined, connectionId: string) {
  const f = findEntries(servers, sharesFilePath());
  const connected = !!f.one && isCurrent(servers![f.one]);
  return {
    connected,
    old: Object.values(f.old).flat().length,
    oldIds: Object.keys(f.old),
    ready: connected || (f.old[connectionId] ?? []).some((n) => isCurrent(servers![n])),
  };
}

function changeConfigs(change: (servers: Record<string, McpEntry>) => boolean, create: boolean) {
  for (const dir of claudeConfigDirs()) {
    const file = path.join(dir, CONFIG_FILE);
    if (!create && !fs.existsSync(file)) continue;
    const cfg = readConfig(file);
    if (!change((cfg.mcpServers ??= {}))) continue;
    if (fs.existsSync(file) && !fs.existsSync(file + '.rowlight-backup')) fs.copyFileSync(file, file + '.rowlight-backup');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, JSON.stringify(cfg, null, 2), 'utf8');
  }
}

function dropOurs(servers: Record<string, McpEntry>): boolean {
  const f = findEntries(servers, sharesFilePath());
  const names = [...(f.one ? [f.one] : []), ...Object.values(f.old).flat()];
  for (const n of names) delete servers[n];
  return names.length > 0;
}

/** Writes the one entry in every Claude Desktop config found, in place of the old ones (one per connection). */
export function connectDesktop() {
  changeConfigs((servers) => {
    dropOurs(servers);
    servers[oneName(servers, sharesFilePath())] = bridgeEntry();
    return true;
  }, true);
}

/** The entry pointed at this program, when it is one of ours that starts an older or moved one. */
export const relink = (e: McpEntry, ids: ReadonlySet<string>) =>
  relinked(e, { command: bridgeCommand(), script: bridgeScriptPath(), sharesFile: sharesFilePath() }, ids);

export function relinkDesktop(ids: ReadonlySet<string>): string[] {
  const done = new Set<string>();
  changeConfigs((servers) => {
    let changed = false;
    for (const [name, e] of Object.entries(servers)) {
      const next = relink(e, ids);
      if (next) { servers[name] = next; done.add(name); changed = true; }
    }
    return changed;
  }, false);
  return [...done];
}

export function disconnectDesktop() {
  changeConfigs(dropOurs, false);
}
