// Connects Rowlight shares to Claude Code: the VS Code extension, the terminal CLI and the
// Code tab of the Claude desktop app all read the same user-level MCP list in %USERPROFILE%\.claude.json.
//
// We never edit .claude.json ourselves (Claude Code rewrites it constantly); we call Claude Code's
// own CLI:  claude mcp add-json <name> <json> --scope user
// The entry starts the same token-free bridge as Claude Desktop.

import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { appState, bridgeEntry, claudeConfigDirs, connectDesktop, desktopState, disconnectDesktop, isCurrent, relink, sharesFilePath } from './claudeDesktop';
import { findEntries, oneName, type ClaudeAppState, type ClaudeSetup } from '../shared/claudeShares';

const home = () => process.env.USERPROFILE ?? os.homedir();
const CLI = process.platform === 'win32' ? 'claude.exe' : 'claude';

/** Newest Claude Code program bundled with a VS Code-family editor extension. */
function editorBundledCli(): string | undefined {
  const found: { file: string; mtime: number }[] = [];
  for (const editor of ['.vscode', '.vscode-insiders', '.cursor', '.windsurf']) {
    const extDir = path.join(home(), editor, 'extensions');
    let names: string[] = [];
    try { names = fs.readdirSync(extDir); } catch { continue; }
    for (const n of names) {
      if (!n.startsWith('anthropic.claude-code')) continue;
      const file = path.join(extDir, n, 'resources', 'native-binary', CLI);
      try { found.push({ file, mtime: fs.statSync(file).mtimeMs }); } catch { /* no binary */ }
    }
  }
  return found.sort((a, b) => b.mtime - a.mtime)[0]?.file;
}

export function findClaudeCli(): string | undefined {
  if (process.env.LITESQL_CLAUDE_CLI) return process.env.LITESQL_CLAUDE_CLI;
  const candidates = [path.join(home(), '.local', 'bin', CLI)];
  // Apps started from the Mac Dock or a Linux menu do not get the terminal's PATH.
  if (process.platform !== 'win32') candidates.push('/opt/homebrew/bin/claude', '/usr/local/bin/claude', path.join(home(), '.npm-global', 'bin', 'claude'));
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) if (dir) candidates.push(path.join(dir, CLI));
  for (const c of candidates) if (fs.existsSync(c)) return c;
  return editorBundledCli();
}

function run(cli: string, args: string[], cwd?: string): Promise<{ ok: boolean; out: string }> {
  return new Promise((resolve) => {
    execFile(cli, args, { cwd, timeout: 30_000, windowsHide: true }, (err, stdout, stderr) =>
      resolve({ ok: !err, out: `${stdout}${stderr}`.trim() }));
  });
}

function readClaudeJson(): any {
  const file = process.env.LITESQL_CLAUDE_JSON ?? path.join(home(), '.claude.json');
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; }
}

export function codeState(connectionId: string): ClaudeAppState & { oldIds: string[] } {
  return { found: !!findClaudeCli(), ...appState(readClaudeJson().mcpServers, connectionId) };
}

/**
 * Old versions (when the app was called LiteSQL) told you to run "claude mcp add --transport http litesql-… --header Bearer …".
 * Those project-level entries hold a dead token and would hide the new user-level one, so remove them.
 */
async function removeLegacyHttpEntries(cli: string, name: string) {
  const projects = readClaudeJson().projects ?? {};
  for (const [projectPath, p] of Object.entries<any>(projects)) {
    for (const [key, e] of Object.entries<any>(p?.mcpServers ?? {})) {
      const legacy = (key === name || key.startsWith('litesql-') || key.startsWith('lumensql-') || key.startsWith('rowlight-')) && e?.type === 'http' && /^http:\/\/(127\.0\.0\.1|localhost):\d+\/mcp$/.test(String(e?.url ?? ''));
      if (legacy && fs.existsSync(projectPath)) await run(cli, ['mcp', 'remove', key, '--scope', 'local'], projectPath);
    }
  }
}

const remove = (cli: string, name: string) => run(cli, ['mcp', 'remove', name, '--scope', 'user']);

/** Adds the one entry first; the old ones (one per connection) go only when that worked. */
async function connectCode(cli: string) {
  const servers = readClaudeJson().mcpServers;
  const f = findEntries(servers, sharesFilePath());
  const name = f.one ?? oneName(servers, sharesFilePath());
  if (!f.one || !isCurrent(servers[f.one])) {
    if (f.one) await remove(cli, f.one);
    const r = await run(cli, ['mcp', 'add-json', name, JSON.stringify({ type: 'stdio', ...bridgeEntry() }), '--scope', 'user']);
    if (!r.ok) throw new Error('Claude Code could not add the server:\n' + r.out);
  }
  for (const old of Object.values(f.old).flat()) await remove(cli, old); // one at a time: they all write the same file
  const left = Object.values(findEntries(readClaudeJson().mcpServers, sharesFilePath()).old).flat();
  if (left.length) throw new Error('Claude Code did not remove these old entries: ' + left.join(', '));
  await removeLegacyHttpEntries(cli, name);
}

export async function relinkCode(ids: ReadonlySet<string>): Promise<string[]> {
  const cli = findClaudeCli();
  const done: string[] = [];
  if (!cli) return done;
  for (const [name, e] of Object.entries<any>(readClaudeJson().mcpServers ?? {})) {
    const next = relink(e, ids);
    if (!next) continue;
    await remove(cli, name);
    const r = await run(cli, ['mcp', 'add-json', name, JSON.stringify(next), '--scope', 'user']);
    if (!r.ok) throw new Error(`${name}: ${r.out}`);
    done.push(name);
  }
  return done;
}

async function disconnectCode(cli: string) {
  const f = findEntries(readClaudeJson().mcpServers, sharesFilePath());
  for (const name of [...(f.one ? [f.one] : []), ...Object.values(f.old).flat()]) {
    const r = await remove(cli, name);
    if (!r.ok) throw new Error(`Claude Code could not remove ${name}:\n${r.out}`);
  }
}

// ---------- both Claude apps together (the Share dialog) ----------

export function claudeSetup(connectionId: string, errors: string[] = []): ClaudeSetup {
  const { oldIds: a, ...desktop } = desktopState(connectionId);
  const { oldIds: b, ...code } = codeState(connectionId);
  return { desktop, code, oldConnections: new Set([...a, ...b]).size, errors };
}

/** Runs the change for each app that is there. A problem in one app does not stop the other. */
async function eachApp(connectionId: string, desktop: () => void, code: (cli: string) => Promise<void>): Promise<ClaudeSetup> {
  const errors: string[] = [];
  const text = (e: unknown) => String((e as Error)?.message ?? e);
  if (claudeConfigDirs().length) try { desktop(); } catch (e) { errors.push('Claude desktop app: ' + text(e)); }
  const cli = findClaudeCli();
  if (cli) try { await code(cli); } catch (e) { errors.push('Claude Code: ' + text(e)); }
  return claudeSetup(connectionId, errors);
}

export const connectClaude = (id: string) => eachApp(id, connectDesktop, connectCode);
export const disconnectClaude = (id: string) => eachApp(id, disconnectDesktop, disconnectCode);
