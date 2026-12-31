// Claude Desktop ⇄ Rowlight bridge (MCP over stdio).
//
// Claude can only start local programs as MCP servers, so its config runs:
//   Rowlight.exe <this file> --all-connections      (with ELECTRON_RUN_AS_NODE=1)
// One bridge serves every connection: each tool call names the connection it is for.
// Entries made by Rowlight 0.17.11 and older use --connection <id>, one bridge per connection. They still work.
// The bridge answers initialize / tools/list itself (so the tools are always visible), and forwards
// tool calls to Rowlight's share server. It reads the CURRENT address + token of the share from
// %APPDATA%\Rowlight\mcp-shares.json on every call, so the config never contains a token and you never
// have to copy one. If Rowlight is not sharing the connection, the tool call returns a clear message.
//
// stdout is reserved for JSON-RPC messages; diagnostics go to stderr (Claude Desktop logs it).

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import readline from 'node:readline';
import { pickProtocolVersion, SERVER_VERSION, TOOLS, TOOLS_FOR_ALL } from '../main/mcpTools';
import { ONE_FLAG, pickShare, shareNames, type ShareEntry } from '../shared/claudeShares';

const args = process.argv.slice(2);
const argValue = (flag: string) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
const forAll = args.includes(ONE_FLAG);
const connectionId = argValue('--connection') ?? '';
const connectionName = argValue('--name') ?? 'database';
const sharesFile = argValue('--shares') ?? path.join(process.env.APPDATA ?? '', 'Rowlight', 'mcp-shares.json');

const NOT_SHARING =
  `Rowlight is not sharing "${connectionName}" right now. Ask the user to open Rowlight, connect to "${connectionName}", ` +
  'click "✦ Share with Claude" and then "Start sharing". Then try again.';

function send(msg: unknown) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

function currentShares(): Record<string, ShareEntry> {
  try {
    return JSON.parse(fs.readFileSync(sharesFile, 'utf8')) as Record<string, ShareEntry>;
  } catch {
    return {};
  }
}

/** Calls that wait for Rowlight, by request id: "cancelled" from Claude ends them. */
const waiting = new Map<unknown, AbortController>();

/** No time limit here: Rowlight has one (Settings), and calls can wait behind another query. (fetch gives up after 5 minutes.)
 *  When Rowlight closes, the connection breaks and this fails at once. */
function post(url: string, token: string, body: string, signal: AbortSignal): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method: 'POST', signal, agent: false,
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: 'Bearer ' + token, 'Content-Length': Buffer.byteLength(body) } }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString('utf8') }));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.end(body);
  });
}

/** Null: Claude cancelled the call and expects no answer. */
async function forward(msg: any): Promise<unknown | null> {
  const reply = (text: string, isError: boolean) => ({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text }], isError } });
  const toolError = (text: string) => reply(text, true);
  const shares = currentShares();
  let share: ShareEntry | undefined = shares[connectionId];
  let notSharing = NOT_SHARING;
  if (forAll) {
    const names = shareNames(shares);
    if (msg.params?.name === 'list_connections') return reply(names.length ? 'Shared now:\n' + names.map((n) => `- ${n}`).join('\n') : (pickShare({}, '') as { error: string }).error, false);
    const { connection, ...toolArgs } = msg.params?.arguments ?? {};
    const picked = pickShare(shares, connection);
    if ('error' in picked) return toolError(picked.error);
    share = picked.share;
    notSharing = (pickShare({}, '') as { error: string }).error;
    msg = { ...msg, params: { ...msg.params, arguments: toolArgs } };
  }
  if (!share) return toolError(notSharing);
  const stop = new AbortController();
  waiting.set(msg.id, stop);
  try {
    const res = await post(share.url, share.token, JSON.stringify(msg), stop.signal);
    if (res.status === 401) return toolError(notSharing); // sharing was restarted with a new token
    const text = res.text;
    if (!text) return toolError(`Rowlight returned HTTP ${res.status}`);
    const answer = JSON.parse(text);
    // Always say where the answer comes from, so a result is never taken for another database.
    if (forAll && Array.isArray(answer?.result?.content)) answer.result.content.push({ type: 'text', text: `(Connection: ${share.name})` });
    return answer;
  } catch {
    if (stop.signal.aborted) return null;
    return toolError(notSharing); // Rowlight closed or sharing stopped
  } finally {
    waiting.delete(msg.id);
  }
}

async function handle(msg: any) {
  if (!msg || typeof msg !== 'object' || typeof msg.method !== 'string') return;
  const isRequest = msg.id !== undefined && msg.id !== null;
  if (msg.method === 'notifications/cancelled') waiting.get(msg.params?.requestId)?.abort();
  if (!isRequest) return; // notifications
  const ok = (result: unknown) => send({ jsonrpc: '2.0', id: msg.id, result });
  switch (msg.method) {
    case 'initialize':
      return ok({
        protocolVersion: pickProtocolVersion(msg.params?.protocolVersion),
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'rowlight', version: SERVER_VERSION },
        instructions: (forAll
          ? 'Read-only SQL access to the database connections the user shares in Rowlight. Call list_connections first and pass the "connection" to every other tool. '
          : `Read-only SQL access to the Rowlight connection "${connectionName}" (only while it is shared in Rowlight). `) +
          'Use list_tables and describe_table before writing queries.',
      });
    case 'ping':
      return ok({});
    case 'tools/list':
      return ok({ tools: forAll ? TOOLS_FOR_ALL : TOOLS });
    case 'resources/list':
      return ok({ resources: [] });
    case 'prompts/list':
      return ok({ prompts: [] });
    case 'tools/call': {
      const answer = await forward(msg);
      return answer ? send(answer) : undefined;
    }
    default:
      return send({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: `Method not found: ${msg.method}` } });
  }
}

const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  if (!line.trim()) return;
  let msg: any;
  try {
    msg = JSON.parse(line);
  } catch {
    return send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
  }
  for (const m of Array.isArray(msg) ? msg : [msg]) {
    handle(m).catch((e) => process.stderr.write(`rowlight bridge: ${e?.stack ?? e}\n`));
  }
});
rl.on('close', () => process.exit(0));
process.stderr.write(`rowlight bridge started for ${forAll ? 'all connections' : 'connection ' + connectionId} (shares file: ${sharesFile})\n`);
