// "Share with Claude": a tiny MCP server (Streamable HTTP transport, JSON responses) for ONE open connection.
//
// Security:
// - listens on 127.0.0.1 only, random port
// - random bearer token per share; requests without it get 401
// - Host header must be 127.0.0.1/localhost (DNS-rebinding protection); browser Origins are refused
// - every query goes through the read-only checker AND (MySQL) a READ ONLY session, whatever the
//   connection's own read-only setting
// - row cap 500, a time limit (Settings), every query logged in the app's history (source "ai")

import http from 'node:http';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { McpShareInfo } from '../shared/types';
import type { DbSession } from './session';
import { AI_TAB_PREFIX } from './drivers/driver';
import { toAppError } from './errors';
import { mcpServerName, pickProtocolVersion, ROW_CAP, SERVER_VERSION, TOOLS } from './mcpTools';
import { limited, limitText, type Limited } from '../shared/claudeLimit';

const MAX_BODY = 1_000_000;

interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: any;
}

export class McpShare {
  private server?: http.Server;
  private token = crypto.randomBytes(32).toString('base64url');
  private queue: Promise<unknown> = Promise.resolve(); // one AI query at a time
  private tabId = AI_TAB_PREFIX + crypto.randomUUID();
  info?: McpShareInfo;

  private runs = 0;
  private current?: Limited<string>;

  /** `limit`: seconds, read for every call, so a change in Settings counts at once. `onRunning`: info.running changed. */
  constructor(private session: DbSession, private onActivity: (tool: string, ok: boolean) => void,
    private limit: () => number, private onRunning: () => void) {}

  async start(): Promise<McpShareInfo> {
    this.server = http.createServer((req, res) => {
      this.handle(req, res).catch((e) => {
        if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32603, message: String(e?.message ?? e) } }));
      });
    });
    const port = await new Promise<number>((resolve, reject) => {
      this.server!.once('error', reject);
      this.server!.listen(0, '127.0.0.1', () => resolve((this.server!.address() as AddressInfo).port));
    });
    const url = `http://127.0.0.1:${port}/mcp`;
    const serverName = mcpServerName(this.session.config.name);
    this.info = {
      connectionId: this.session.config.id,
      url,
      token: this.token,
      serverName,
      command: `claude mcp add --transport http ${serverName} ${url} --header "Authorization: Bearer ${this.token}"`,
      startedAt: Date.now(),
      queries: 0,
    };
    return this.info;
  }

  /** The user stopped the query shown as running. */
  stopQuery(id: number): void {
    if (this.info?.running?.id === id) this.current?.stop('The user stopped this query in Rowlight. Do not run it again without asking them.');
  }

  async stop(): Promise<void> {
    this.current?.stop('Sharing was stopped in Rowlight.');
    this.server?.close();
    this.server?.closeAllConnections?.();
    this.server = undefined;
    await this.session.driver.closeTab(this.tabId).catch(() => {});
  }

  // ---------- HTTP ----------

  private send(res: http.ServerResponse, status: number, body?: unknown) {
    res.writeHead(status, body === undefined ? {} : { 'Content-Type': 'application/json' });
    res.end(body === undefined ? undefined : JSON.stringify(body));
  }

  private authorized(req: http.IncomingMessage): boolean {
    const header = req.headers.authorization ?? '';
    const expected = Buffer.from('Bearer ' + this.token);
    const got = Buffer.from(header);
    return got.length === expected.length && crypto.timingSafeEqual(got, expected);
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse) {
    const port = (this.server!.address() as AddressInfo).port;
    const host = String(req.headers.host ?? '');
    if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) return this.send(res, 403, { error: 'bad host' });
    if (req.headers.origin && req.headers.origin !== 'null') return this.send(res, 403, { error: 'browser origins are not allowed' });
    if (!this.authorized(req)) return this.send(res, 401, { error: 'missing or wrong bearer token' });
    if (new URL(req.url ?? '/', 'http://x').pathname !== '/mcp') return this.send(res, 404, { error: 'not found' });
    if (req.method === 'DELETE') return this.send(res, 200);
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      return this.send(res, 405, { error: 'only POST is supported' });
    }

    // Claude gave up or was stopped: nobody reads the answer, so the query must not go on in the database.
    const gone = new AbortController();
    res.on('close', () => { if (!res.writableFinished) gone.abort(); });
    const raw = await readBody(req);
    let msg: JsonRpcRequest | JsonRpcRequest[];
    try {
      msg = JSON.parse(raw);
    } catch {
      return this.send(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
    }
    const batch = Array.isArray(msg) ? msg : [msg];
    const replies = (await Promise.all(batch.map((m) => this.dispatch(m, gone.signal)))).filter(Boolean);
    if (replies.length === 0) return this.send(res, 202); // only notifications
    this.send(res, 200, Array.isArray(msg) ? replies : replies[0]);
  }

  // ---------- JSON-RPC ----------

  private async dispatch(m: JsonRpcRequest, gone: AbortSignal): Promise<unknown | null> {
    const isNotification = m.id === undefined || m.id === null;
    const ok = (result: unknown) => ({ jsonrpc: '2.0', id: m.id, result });
    const fail = (code: number, message: string) => ({ jsonrpc: '2.0', id: m.id ?? null, error: { code, message } });
    if (!m || m.jsonrpc !== '2.0' || typeof m.method !== 'string') return fail(-32600, 'Invalid request');
    if (isNotification) return null; // notifications/initialized etc.

    switch (m.method) {
      case 'initialize': {
        const asked = m.params?.protocolVersion;
        const c = this.session.config;
        return ok({
          protocolVersion: pickProtocolVersion(asked),
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'rowlight', version: SERVER_VERSION },
          instructions:
            `Read-only access to the ${c.type === 'mysql' ? 'MySQL' : 'SQL Server'} connection "${c.name}"` +
            (c.database ? ` (default database: ${c.database})` : '') +
            `. Use list_tables and describe_table before writing queries. Max ${ROW_CAP} rows per query, time limit ${limitText(this.limit())}.`,
        });
      }
      case 'ping':
        return ok({});
      case 'tools/list':
        return ok({ tools: TOOLS });
      case 'tools/call':
        return ok(await this.callTool(String(m.params?.name ?? ''), m.params?.arguments ?? {}, gone));
      case 'resources/list':
        return ok({ resources: [] });
      case 'prompts/list':
        return ok({ prompts: [] });
      default:
        return fail(-32601, `Method not found: ${m.method}`);
    }
  }

  private async callTool(name: string, args: Record<string, unknown>, gone: AbortSignal) {
    const text = (t: string, isError = false) => ({ content: [{ type: 'text', text: t }], isError });
    let done = false;
    try {
      // The timer starts when the tool actually runs; the next call waits until the DB call has
      // really finished (when it is stopped we cancel it, which ends it quickly).
      let call: Limited<string> | undefined;
      const work = this.queue.then(async () => {
        if (gone.aborted) throw new Error('Cancelled before it started.');
        call = limited((stopped) => this.runTool(name, args, stopped), this.limit() * 1000, () => this.session.cancel(this.tabId));
        this.current = call;
        const leave = () => call!.stop('Claude stopped waiting for this query.');
        gone.addEventListener('abort', leave);
        if (name === 'query') this.setRunning({ id: ++this.runs, sql: String(args.sql ?? '').slice(0, 2000), since: Date.now() });
        try { return await call.result; } finally {
          gone.removeEventListener('abort', leave);
          this.current = undefined;
          if (name === 'query') this.setRunning(undefined);
        }
      });
      this.queue = work.catch(() => {}).then(() => call?.ended);
      const out = text(await work);
      done = true;
      return out;
    } catch (e) {
      return text(toAppError(e).message, true);
    } finally {
      if (this.info) this.info.queries++;
      this.onActivity(name, done);
    }
  }

  private setRunning(r: McpShareInfo['running']) {
    if (this.info) this.info.running = r;
    this.onRunning();
  }

  private async runTool(name: string, args: Record<string, unknown>, stopped: () => boolean): Promise<string> {
    const s = this.session;
    const db = typeof args.database === 'string' && args.database ? args.database : s.config.database;
    switch (name) {
      case 'list_tables': {
        if (!db) return 'No default database. Databases:\n' + (await s.driver.listDatabases()).join('\n');
        const tables = await s.driver.listTables(db);
        return `Tables in ${db} (${tables.length}):\n` + tables.map((t) => t.name + (t.kind === 'view' ? ' (view)' : '')).join('\n');
      }
      case 'describe_table': {
        const table = String(args.table ?? '');
        if (!table) throw new Error('"table" is required');
        if (!db) throw new Error('No database given and the connection has no default database');
        const cols = await s.driver.listColumns(db, table);
        if (!cols.length) throw new Error(`Table ${db}.${table} not found`);
        return `${db}.${table}\n` + cols.map((c) => `${c.name}\t${c.type}\t${c.nullable ? 'NULL' : 'NOT NULL'}${c.key === 'PRI' ? '\tPRIMARY KEY' : ''}`).join('\n');
      }
      case 'query': {
        const sql = String(args.sql ?? '');
        if (!sql.trim()) throw new Error('"sql" is required');
        if (typeof args.database === 'string' && args.database) await s.driver.useDatabase(this.tabId, args.database);
        if (stopped()) throw new Error('Stopped.');
        const r = await s.run(this.tabId, sql, ROW_CAP, { source: 'ai', forceReadOnly: true });
        const err = r.messages.find((m) => m.error)?.error;
        if (err) throw new Error(err.message);
        if (r.results.length === 0) return `OK (${r.totalMs} ms, no rows returned)`;
        let budget = ROW_CAP;
        const sets = r.results.map((rs) => {
          const rows = rs.rows.slice(0, Math.max(0, budget));
          budget -= rows.length;
          return { columns: rs.columns, rows, rowCount: rows.length, truncated: rows.length < rs.rows.length || rs.limitApplied };
        });
        const body = sets.length === 1 ? sets[0] : { resultSets: sets };
        return JSON.stringify(body) + (sets.some((x) => x.truncated) ? `\n(Result capped at ${ROW_CAP} rows.)` : '');
      }
      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  }
}

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) { reject(new Error('Request too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}
