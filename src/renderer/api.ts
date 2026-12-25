// Typed access to the preload API. Every call returns Result<T>; `unwrap` throws an ApiError instead.

import type {
  AppError, ChangeSet, ClaudeUsage, TableDetails, SshProfile, UpdateStatus, ColumnInfo, McpShareInfo, ConnectionConfig, HistoryEntry, QueryRunResult, Result, SaveResult, Secrets, SessionInfo, Settings, TableInfo,
} from '../shared/types';

import type { MoveData, MoveSummary } from '../shared/moveFile';

type P<T> = Promise<Result<T>>;

export interface ImportPreview {
  filePath: string;
  names: string[];
  encryptedPasswords: boolean;
}

export interface CodeStatus {
  cliFound: boolean;
  cliPath?: string;
  installed: boolean;
  serverName?: string;
}

export interface DesktopStatus {
  /** Claude Desktop is installed on this PC. */
  found: boolean;
  /** Rowlight is in Claude Desktop's config for this connection. */
  installed: boolean;
  serverName?: string;
  files: string[];
}

interface Api {
  connections: {
    list(): P<ConnectionConfig[]>;
    save(cfg: ConnectionConfig, secrets: Secrets): P<ConnectionConfig>;
    delete(id: string): P<void>;
    test(cfg: ConnectionConfig, secrets: Secrets): P<{ version: string; fingerprint?: string }>;
    pickKeyFile(): P<string | null>;
    forgetHostKey(id: string): P<void>;
    exportFile(ids: string[], passphrase: string | null): P<string | null>;
    importPreview(): P<ImportPreview | null>;
    importFile(filePath: string, passphrase: string | null): P<{ imported: string[] }>;
  };
  /** One file for a new laptop. export / pick: the path, or null when cancelled. */
  move: {
    export(data: MoveData, passphrase: string | null): P<string | null>;
    pick(): P<{ filePath: string; sealed: boolean } | null>;
    open(filePath: string, passphrase: string | null): P<MoveSummary>;
    apply(filePath: string, passphrase: string | null): P<{ imported: string[]; reused: number; idMap: Record<string, string> }>;
  };
  session: {
    connect(id: string, secrets?: Secrets): P<SessionInfo>;
    disconnect(id: string): P<void>;
    setReadOnly(id: string, ro: boolean): P<void>;
    list(): P<SessionInfo[]>;
  };
  meta: {
    databases(id: string): P<string[]>;
    tables(id: string, db: string): P<TableInfo[]>;
    allTables(id: string): P<{ db: string; tables: TableInfo[] }[]>;
    columns(id: string, db: string, table: string): P<ColumnInfo[]>;
    tableDetails(id: string, db: string, table: string): P<TableDetails>;
  };
  query: {
    run(id: string, tabId: string, sql: string): P<QueryRunResult>;
    cancel(id: string, tabId: string): P<void>;
    fetchMore(id: string, tabId: string, sql: string, setIndex: number, offset: number, limit: number): P<{ rows: unknown[][]; hasMore: boolean }>;
    closeTab(id: string, tabId: string): P<void>;
    useDatabase(id: string, tabId: string, db: string): P<void>;
  };
  edit: {
    preview(id: string, changes: ChangeSet): P<string[]>;
    save(id: string, tabId: string, changes: ChangeSet, stopOnWarning: boolean): P<SaveResult>;
  };
  mcp: {
    start(id: string): P<McpShareInfo>;
    stop(id: string): P<void>;
    list(): P<McpShareInfo[]>;
    usage(): P<Record<string, ClaudeUsage>>;
    desktopStatus(id: string): P<DesktopStatus>;
    addDesktop(id: string): P<DesktopStatus>;
    removeDesktop(id: string): P<DesktopStatus>;
    codeStatus(id: string): P<CodeStatus>;
    addCode(id: string): P<CodeStatus>;
    removeCode(id: string): P<CodeStatus>;
  };
  history: { get(id: string): P<HistoryEntry[]>; clear(id: string): P<void> };
  /** Encrypted (DPAPI) key/value store for tab text, saved queries and parameter values. */
  private: { load(): P<{ data: Record<string, string>; encrypted: boolean }>; set(key: string, value: string | null): P<void> };
  settings: { get(): P<Settings>; save(s: Settings): P<Settings> };
  /** html: the same content as a table, for programs that take it (Excel, Teams). Use clipboard.ts, not this. */
  copyText(text: string, html?: string): P<void>;
  readText(): P<string>;
  logError?(text: string): P<void>;
  zoom(what: 'in' | 'out' | 'reset'): P<void>;
  appVersion(): P<string>;
  update: {
    status(): P<UpdateStatus>;
    check(): P<UpdateStatus>;
    download(): P<void>;
    install(): P<void>;
    openReleases(): P<void>;
  };
  /** Save dialog + write; the path, or null when cancelled. */
  exportSaved(text: string): P<string | null>;
  /** Open dialog; the file's text, or null when cancelled. */
  importSaved(): P<string | null>;
  openFile(): P<{ path: string; content: string } | null>;
  saveFile(filePath: string | null, content: string, suggestedName: string): P<string | null>;
  exportResult(format: 'csv' | 'xlsx', columns: string[], rows: unknown[][], name: string): P<string | null>;
  ssh: {
    profiles(): P<SshProfile[]>;
    saveProfile(p: SshProfile, secrets: Secrets, fromConnectionId?: string): P<SshProfile>;
    deleteProfile(id: string): P<void>;
    profileUsage(id: string): P<string[]>;
    forgetProfileHostKey(id: string): P<void>;
    testProfile(p: SshProfile, secrets: Secrets): P<{ fingerprint: string; savedPassword: boolean; usedBy: number }>;
    answerPrompt(requestId: string, answers: string[] | null): P<void>;
  };
  on(event: 'ssh:prompt' | 'session:closed' | 'history:changed' | 'mcp:changed' | 'zoom:changed' | 'update:status', cb: (payload: any) => void): () => void;
}

export const api = (window as unknown as { api: Api }).api;

export class ApiError extends Error {
  constructor(public error: AppError) {
    super(error.message);
  }
}

export async function unwrap<T>(p: P<T>): Promise<T> {
  const r = await p;
  if (!r.ok) throw new ApiError(r.error);
  return r.data;
}

export function errorText(e: unknown): string {
  if (e instanceof ApiError) return e.error.message;
  return String((e as Error)?.message ?? e);
}
