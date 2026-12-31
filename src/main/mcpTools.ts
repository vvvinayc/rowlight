// MCP tool definitions shared by the Rowlight share server (mcpServer.ts) and the
// Claude Desktop bridge (src/bridge/bridge.ts). No Electron / Node imports here.

import { DEFAULT_CLAUDE_LIMIT, limitText } from '../shared/claudeLimit';

export const ROW_CAP = 500;
export const SUPPORTED_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
export const SERVER_VERSION = '0.5.0';

export const TOOLS = [
  {
    name: 'list_tables',
    description: 'List the tables and views in a database. Without "database", uses the default database of the connection; if there is none, lists the databases.',
    inputSchema: { type: 'object', properties: { database: { type: 'string', description: 'Database name (optional)' } } },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'describe_table',
    description: 'Show the columns of a table: name, type, nullability and primary key.',
    inputSchema: {
      type: 'object',
      properties: {
        table: { type: 'string', description: 'Table name (SQL Server: schema.table)' },
        database: { type: 'string', description: 'Database name (optional)' },
      },
      required: ['table'],
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'query',
    description: `Run a READ-ONLY SQL query (SELECT / SHOW / DESCRIBE / EXPLAIN). Writes and DDL are rejected. ` +
      `At most ${ROW_CAP} rows are returned and the query is cancelled after the time limit the user set in Rowlight (${limitText(DEFAULT_CLAUDE_LIMIT)} unless changed). ` +
      `Often this is a live database: filter on indexed columns and keep date ranges small.`,
    inputSchema: {
      type: 'object',
      properties: {
        sql: { type: 'string', description: 'The SQL to run' },
        database: { type: 'string', description: 'Database to run it in (optional)' },
      },
      required: ['sql'],
    },
    annotations: { readOnlyHint: true },
  },
];

/** The tools of the one bridge for all connections: the same ones, with the connection to use. */
export const TOOLS_FOR_ALL = [
  {
    name: 'list_connections',
    description: 'List the database connections the user shares in Rowlight right now. Call this first.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true },
  },
  ...TOOLS.map((t) => ({
    ...t,
    inputSchema: {
      ...t.inputSchema,
      properties: {
        connection: { type: 'string', description: 'Name of the connection, exactly as list_connections gives it. Needed when more than one is shared; do not guess between them.' },
        ...t.inputSchema.properties,
      },
    },
  })),
];

export function pickProtocolVersion(asked: unknown): string {
  return typeof asked === 'string' && SUPPORTED_VERSIONS.includes(asked) ? asked : SUPPORTED_VERSIONS[1];
}

/** Server name used in Claude configs, e.g. "rowlight-prod-db". */
export function mcpServerName(connectionName: string): string {
  return 'rowlight-' + (connectionName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'db');
}
