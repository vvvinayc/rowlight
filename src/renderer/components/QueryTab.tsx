// One query tab: Monaco editor + toolbar + results (one sub-tab per result set, plus Messages).

import React, { useEffect, useReducer, useRef, useState } from 'react';
import type { ConnectionConfig, QueryRunResult, ResultSet, SaveResult, SessionInfo } from '../../shared/types';
import { api, ApiError, errorText, unwrap } from '../api';
import { copyText } from '../clipboard';
import { CopyButton } from './CopyButton';
import { metaCache, subscribe as subscribeMeta } from '../metaCache';
import { ParamsDialog } from './ParamsDialog';
import { SaveQueryDialog } from './SavedQueries';
import { CompareView, ComparePicker, type CompareData } from './CompareView';
import { Icon, MenuButton } from './Icon';
import { compareTables, isReadOnlyQuery } from '../../shared/compare';
import { countHidden } from '../../shared/columnRules';
import { addPin, MAX_PINS, pinTime, type PinnedResult } from '../../shared/pins';
import { allNumbers, isTextType, listColumn, listPaste, pastedList, toSqlList } from '../../shared/pasteList';
import { findParams, fillParams } from '../../shared/sqlParams';
import { applyCommentFix, suggestCommentFix, type CommentFix, formatEditor, minifyJsonInEditor, monaco, registerEditorContext, statementsWithoutWhere, updateHints } from '../monacoSetup';
import { closestNames, fixBareStars, maskSql, parseMissingName, replaceName, smartStatements, statementAt, withSemicolons, type MissingName } from '../../shared/sqlSmart';
import { parseTableRefs, baseName } from '../../shared/sqlAssist';
import { smart } from '../smart';
import { mod } from '../platform';
import { editorTheme } from '../theme';
import { colorOf } from '../../shared/defaults';
import { ConfirmDialog } from './Dialogs';
import { liveQuestion, runButton } from '../../shared/connectRun';
import { ResultsGrid } from './ResultsGrid';
import { useResultEdits } from './useRowEdits';
import { ErrorBoundary } from './ErrorBoundary';


type ResultLayout = 'tabs' | 'stacked';
const LAYOUT_KEY = 'litesql.resultLayout'; // remembered for all tabs
const EDITOR_H_KEY = 'rowlight.editorHeight';
const RESULTS_OPEN_KEY = 'rowlight.resultsOpen';

/** Height of one grid in the stacked layout: fits small results, caps big ones (they scroll inside). */
function stackedHeight(rows: number): number {
  const toolbarAndHeader = 34 + 2 * 24 + 26;
  return Math.min(420, Math.max(150, toolbarAndHeader + Math.max(rows, 1) * 24 + 18));
}

export interface TabState {
  id: string;
  connId: string;
  title: string;
  initialSql: string;
  /** Run the initial SQL as soon as the tab opens (used by double-click on a table). */
  autoRun?: boolean;
  /** .sql file this tab was opened from / saved to. */
  filePath?: string;
  /** "user": renamed by double-click (kept); "auto": named after the query's main table (updated when it changes). */
  named?: 'user' | 'auto';
  /** Saved query this tab was opened from (☆ Save then offers "Update"). */
  savedId?: string;
}

export interface EditorHandle {
  insert(text: string): void;
  focus(): void;
  getText(): string;
}

interface Props {
  tab: TabState;
  active: boolean;
  conn: ConnectionConfig;
  session?: SessionInfo;
  onNewTab(): void;
  /** Opens SQL in a new query tab of the same connection. */
  onOpenSql(sql: string, run?: boolean): void;
  onToggleReadOnly(): void;
  onRegister(tabId: string, h: EditorHandle | null): void;
  onStatus(msg: string): void;
  onHistoryChanged(): void;
  onShare(): void;
  onTextChange(tabId: string, text: string): void;
  /** True while this connection is shared with Claude. */
  shared: boolean;
  /** All connections and the open sessions, for "⇄ Compare with …". */
  connections: ConnectionConfig[];
  sessions: Record<string, SessionInfo>;
  /** Null: not connected (the reason is already shown). */
  onConnect(id: string): Promise<SessionInfo | null>;
  /** This tab's connection is being opened. */
  connecting: boolean;
  /** Rows a SELECT returns at first (the auto-LIMIT; 0 = all). Changed from the toolbar, applies everywhere. */
  rowLimit: number;
  onRowLimit(n: number): void;
  /** After a run: the main table of the query, so the tab can be named after it. */
  onAutoTitle(table: string): void;
  /** This tab was saved as / linked to a saved query. */
  onLinkSaved?(savedId: string, name: string): void;
}

const LIMIT_CHOICES = [100, 200, 500, 1000, 5000, 0];

const COMPARE_LAST_KEY = 'rowlight.compareLast';
function lastCompare(connId: string): string | undefined {
  try { return JSON.parse(localStorage.getItem(COMPARE_LAST_KEY) ?? '{}')[connId]; } catch { return undefined; }
}
function rememberCompare(connId: string, otherId: string) {
  try { const m = JSON.parse(localStorage.getItem(COMPARE_LAST_KEY) ?? '{}'); m[connId] = otherId; localStorage.setItem(COMPARE_LAST_KEY, JSON.stringify(m)); } catch { /* not important */ }
}

type RunMode = 'cursor' | 'script';

/** Briefly highlights what Ctrl+Enter is about to run, so it is clear which statement ran. */
function flashRange(editor: monaco.editor.IStandaloneCodeEditor, model: monaco.editor.ITextModel, start: number, end: number) {
  const a = model.getPositionAt(start);
  const b = model.getPositionAt(end);
  const deco = editor.createDecorationsCollection([{ range: new monaco.Range(a.lineNumber, a.column, b.lineNumber, b.column), options: { className: 'run-flash', isWholeLine: false } }]);
  setTimeout(() => deco.clear(), 700);
}

export function QueryTab({ tab, active, conn, session, onNewTab, onOpenSql, onToggleReadOnly, onRegister, onStatus, onHistoryChanged, onShare, shared, onTextChange, connections, sessions, onConnect, connecting, rowLimit, onRowLimit, onAutoTitle, onLinkSaved }: Props) {
  const textChangeRef = useRef(onTextChange);
  textChangeRef.current = onTextChange;
  const onStatusRef = useRef(onStatus);
  onStatusRef.current = onStatus;
  /** Is the column before "in (" / "=" a text column? Looked up in the table metadata (cached). */
  const columnIsTextRef = useRef<(before: string) => Promise<boolean>>(async () => false);
  const columnIsText = (before: string) => columnIsTextRef.current(before);
  const hostRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const [db, setDb] = useState(session?.currentDatabase ?? conn.database);
  const dbRef = useRef(db);
  dbRef.current = db;
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<QueryRunResult | null>(null);
  /** One-line SQL whose "--" comment hides the rest: the proposed layout, shown before it is used. */
  const [commentFix, setCommentFix] = useState<CommentFix | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The save that MySQL's warnings undid: offered again as it is, next to its error. */
  const [saveAnyway, setSaveAnyway] = useState<{ rs: ResultSet; error: string } | null>(null);
  /** New rows that were saved but are not in the reloaded result. */
  const [notice, setNotice] = useState<{ text: string; sql: string } | null>(null);
  const [paramAsk, setParamAsk] = useState<{ names: string[]; textNames: string[]; resolve(v: Record<string, string> | null): void } | null>(null);
  const [saving2, setSavingQuery] = useState<string | null>(null);
  /** The selection, else the statement under the cursor, else the whole script. */
  const queryForSave = () => {
    const editor = editorRef.current;
    const model = editor?.getModel();
    if (!editor || !model) return '';
    const sel = editor.getSelection();
    if (sel && !sel.isEmpty()) return model.getValueInRange(sel);
    const text = model.getValue();
    const r = statementAt(smartStatements(text, { blankLines: smart().blankLineSplit, dialect: conn.type }), model.getOffsetAt(editor.getPosition() ?? { lineNumber: 1, column: 1 }));
    return r ? text.slice(r.start, r.end) : text;
  };
  const saveQueryRef = useRef<() => void>(() => {});
  saveQueryRef.current = () => {
    const sql = queryForSave();
    if (!sql.trim()) { onStatus('Nothing to save: write a query first'); return; }
    setSavingQuery(sql);
  };
  const askParams = async (names: string[], sql = '') => {
    // Which parameters are compared with a text column (loan_id VARCHAR in (:ids)): pasted numbers get quotes there.
    const textNames: string[] = [];
    await Promise.all(names.map(async (n) => {
      const at = sql.search(new RegExp(':' + n + '(?![\\w])'));
      if (at > 0 && await columnIsText(sql.slice(0, at)).catch(() => false)) textNames.push(n);
    }));
    return new Promise<Record<string, string> | null>((resolve) => setParamAsk({ names, textNames, resolve }));
  };
  /** "Did you mean …?" for an unknown column / table in the last error. */
  const [fix, setFix] = useState<{ missing: MissingName; options: string[]; sql: string } | null>(null);
  const [view, setView] = useState<number | 'messages' | 'compare' | { pin: number }>(0);
  /** Results kept in their own tab. Only in memory, like every result. */
  const [pins, setPins] = useState<PinnedResult[]>([]);
  const resultAt = useRef(0);
  /** Pins folded to one line in the stacked layout. */
  const [foldedPins, setFoldedPins] = useState<number[]>([]);
  const stackRef = useRef<HTMLDivElement>(null);
  // A new result below the pins must be visible: otherwise it looks as if the query returned nothing.
  useEffect(() => {
    const box = stackRef.current;
    const item = box?.querySelector('.first-new');
    if (!box || !item || !pins.length) return;
    const b = box.getBoundingClientRect(), r = item.getBoundingClientRect();
    if (r.top < b.top) box.scrollTop += r.top - b.top;
    else if (r.bottom > b.bottom) box.scrollTop += Math.min(r.bottom - b.bottom, r.top - b.top);
  }, [result]); // eslint-disable-line react-hooks/exhaustive-deps
  const [compare, setCompare] = useState<CompareData | null>(null);
  const [picker, setPicker] = useState(false);
  const compareSessions = useRef(new Set<string>());
  useEffect(() => () => { for (const id of compareSessions.current) api.query.closeTab(id, tab.id + '~cmp'); }, [tab.id]);
  // Editor height (the divider) and whether the results panel is open are remembered across tabs and restarts.
  const [editorH, setEditorHState] = useState(() => {
    try { const v = Number(localStorage.getItem(EDITOR_H_KEY)); return v >= 80 ? v : 260; } catch { return 260; }
  });
  const setEditorH = (h: number) => { setEditorHState(h); try { localStorage.setItem(EDITOR_H_KEY, String(h)); } catch { /* ignore */ } };
  const [resultsOpen, setResultsOpenState] = useState(() => {
    try { return localStorage.getItem(RESULTS_OPEN_KEY) !== '0'; } catch { return true; }
  });
  const setResultsOpen = (open: boolean) => { setResultsOpenState(open); try { localStorage.setItem(RESULTS_OPEN_KEY, open ? '1' : '0'); } catch { /* ignore */ } };
  const toggleResultsRef = useRef<() => void>(() => {});
  toggleResultsRef.current = () => setResultsOpen(!resultsOpen);
  const activeRef = useRef(active);
  activeRef.current = active;
  const [layout, setLayout] = useState<ResultLayout>(() => {
    // Stacked (one result below the other, like SSMS) unless the user picked Tabs.
    try { return localStorage.getItem(LAYOUT_KEY) === 'tabs' ? 'tabs' : 'stacked'; } catch { return 'stacked'; }
  });
  const runRef = useRef<(rerunSql?: string, mode?: RunMode) => void>(() => {});
  const doFormatRef = useRef<() => void>(() => {});
  const newTabRef = useRef(onNewTab);
  newTabRef.current = onNewTab;
  const connected = !!session;
  const sessionRef = useRef(session);
  sessionRef.current = session;
  /** Run is waiting for the connection; `off`: the user pressed Stop, so nothing runs. */
  const waitRef = useRef<{ off: boolean } | null>(null);
  const [waiting, setWaiting] = useState(false);
  /** Run opened this connection and nothing ran or was answered yet: the PROD / DR question is still due. */
  const questionDue = useRef(false);
  const aliveRef = useRef(true);
  useEffect(() => { aliveRef.current = true; return () => { aliveRef.current = false; }; }, []);
  const [ask, setAsk] = useState<{ title: string; text: string; okText: string; resolve(ok: boolean): void } | null>(null);
  // A new connection starts in its default database: the one picked in this tab is set again before anything runs.
  const dbLost = useRef(false);
  useEffect(() => { if (!session) dbLost.current = true; }, [session]);
  async function restoreDb(info = sessionRef.current) {
    if (!dbLost.current || !info) return;
    if (dbRef.current && dbRef.current !== info.currentDatabase) await unwrap(api.query.useDatabase(conn.id, tab.id, dbRef.current));
    dbLost.current = false;
  }
  const button = runButton({ connected, connecting: connecting || waiting, running, auto: smart().autoConnect });
  /** Connects for Run. False: do not run (failed, stopped, or the tab was closed). */
  async function connectForRun(): Promise<boolean> {
    const wait = { off: false };
    waitRef.current = wait;
    setWaiting(true);
    try {
      const info = await onConnect(conn.id);
      if (wait.off && info) onStatus(`Connected to ${conn.name}. You pressed Stop, so the query did not run`);
      if (wait.off || !aliveRef.current) return false;
      if (!info) { onStatus(`Not connected to ${conn.name}: the query did not run`); return false; }
      sessionRef.current = info;
      return true;
    } finally {
      if (waitRef.current === wait) { waitRef.current = null; setWaiting(false); }
    }
  }

  // The DB dropdown lists the server's databases: load them as soon as the connection is open and
  // re-render when the list arrives (before, it only appeared after the first query).
  const [, metaChanged] = useReducer((x: number) => x + 1, 0);
  useEffect(() => subscribeMeta(metaChanged), []);
  useEffect(() => {
    if (session) metaCache.databases(conn.id).catch(() => {});
  }, [session, conn.id]);

  // ---------- load more (results cut by the auto-LIMIT) ----------
  const [paging, setPaging] = useState<Record<number, { hasMore: boolean; loading: boolean }>>({});
  const pagedResults = useRef<ResultSet[]>([]);
  useEffect(() => {
    const before = pagedResults.current;
    const now = result?.results ?? [];
    pagedResults.current = now;
    // A result that was only kept (another one was reloaded after Save) keeps its own paging.
    setPaging((p) => Object.fromEntries(now.map((rs, i) => [i, before[i] === rs && p[i] ? p[i]
      : { hasMore: rs.limitApplied && !!rs.pageLimit && !!rs.sql, loading: false }])));
  }, [result]);
  async function loadMore(i: number) {
    const rs = result?.results[i];
    const pg = paging[i];
    if (!rs || !rs.sql || !rs.pageLimit || !pg?.hasMore || pg.loading || running) return;
    setPaging((p) => ({ ...p, [i]: { ...p[i], loading: true } }));
    try {
      await restoreDb();
      const r = await unwrap(api.query.fetchMore(conn.id, tab.id, rs.sql, rs.setIndex ?? 0, rs.rows.length, rs.pageLimit));
      // Same result object (so the grid keeps sort / filters / scroll), new rows array (so React re-renders).
      rs.rows = rs.rows.concat(r.rows);
      setPaging((p) => ({ ...p, [i]: { hasMore: r.hasMore, loading: false } }));
      onStatus(r.rows.length ? `Loaded ${r.rows.length.toLocaleString()} more rows (${rs.rows.length.toLocaleString()} in total)` : 'No more rows');
    } catch (e) {
      setError(errorText(e));
      setPaging((p) => ({ ...p, [i]: { hasMore: false, loading: false } }));
    }
  }

  /** "All rows" on one result: fetch the rest in big pages (asks before going past 100,000 rows). */
  async function loadAll(i: number) {
    const rs = result?.results[i];
    if (!rs || !rs.sql || !paging[i]?.hasMore || paging[i]?.loading || running) return;
    setPaging((p) => ({ ...p, [i]: { ...p[i], loading: true } }));
    let more = true;
    let asked = false;
    try {
      await restoreDb();
      while (more) {
        const r = await unwrap(api.query.fetchMore(conn.id, tab.id, rs.sql, rs.setIndex ?? 0, rs.rows.length, 10000));
        rs.rows = rs.rows.concat(r.rows);
        more = r.hasMore;
        setPaging((p) => ({ ...p, [i]: { hasMore: more, loading: more } }));
        onStatus(`Loading all rows… ${rs.rows.length.toLocaleString()}`);
        if (more && !asked && rs.rows.length >= 100000) {
          asked = true;
          if (!window.confirm(`${rs.rows.length.toLocaleString()} rows loaded and there are more. Keep loading?`)) break;
        }
      }
      setPaging((p) => ({ ...p, [i]: { hasMore: more, loading: false } }));
      onStatus(`${rs.rows.length.toLocaleString()} rows loaded${more ? ' (stopped, more available)' : ' (all)'}`);
    } catch (e) {
      setError(errorText(e));
      setPaging((p) => ({ ...p, [i]: { hasMore: false, loading: false } }));
    }
  }

  const [saving, setSaving] = useState(false);
  const [showSql, setShowSql] = useState(false);
  const [sqlPreview, setSqlPreview] = useState<Record<number, string[]>>({});

  // Inline editing: every result that maps to one table with a primary key can be edited, each with its own Save.
  const editsOf = useResultEdits(smart().saveChecks);
  const pendingResults = (result?.results ?? [])
    .map((rs, i) => ({ rs, i, e: editsOf(rs) }))
    .filter((x) => x.e.pending.length > 0);
  const pendingCount = pendingResults.reduce((a, x) => a + x.e.pending.length, 0);
  const resetAllEdits = () => { for (const x of pendingResults) x.e.reset(); };
  useEffect(() => { if (!pendingCount) setShowSql(false); }, [pendingCount]);

  // SQL preview for the pending-changes panel (built by the main process, values inlined).
  useEffect(() => {
    if (!showSql || !pendingCount) { setSqlPreview({}); return; }
    let alive = true;
    for (const { i, e } of pendingResults) {
      const cs = e.changeSet();
      if (!cs) continue;
      const put = (lines: string[]) => { if (alive) setSqlPreview((p) => ({ ...p, [i]: lines })); };
      unwrap(api.edit.preview(conn.id, cs)).then(put).catch((err) => put(['-- ' + errorText(err)]));
    }
    return () => { alive = false; };
  }, [showSql, editsOf, result]); // eslint-disable-line react-hooks/exhaustive-deps

  // Create the editor once.
  useEffect(() => {
    const model = monaco.editor.createModel(tab.initialSql, conn.type === 'mysql' ? 'mysql' : 'sql');
    registerEditorContext(model, { connectionId: conn.id, type: conn.type, getDatabase: () => dbRef.current });
    const editor = monaco.editor.create(hostRef.current!, {
      model,
      theme: editorTheme(),
      automaticLayout: true,
      minimap: { enabled: false },
      fontSize: 13,
      fontFamily: 'Consolas, "Cascadia Mono", monospace',
      scrollBeyondLastLine: false,
      wordWrap: 'off',
      tabSize: 2,
      renderLineHighlight: 'line',
      // snippetsPrevent…: must be given. Left out, Monaco takes it as true here (it uses the default of another option),
      // and nothing is suggested while the values of a picked function, CONCAT(a, b), are typed.
      suggest: { showWords: false, snippetsPreventQuickSuggestions: false },
      quickSuggestions: { other: true, comments: false, strings: false },
      // Like SSMS: Alt+drag selects a box (type once, every line gets it); Ctrl+Click adds another cursor.
      multiCursorModifier: 'ctrlCmd',
    });
    editorRef.current = editor;
    (hostRef.current as any).__editor = editor; // handy for debugging from DevTools
    // Ctrl+Enter is handled by a window listener below. editor.addCommand registers shortcuts globally, so with
    // several tabs open the most recently created editor received them and the visible tab did not run.
    // addAction is scoped to this editor instance.
    editor.addAction({ id: 'rowlight.format', label: 'Format SQL', keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.KeyF], run: () => doFormatRef.current() });
    editor.addAction({ id: 'rowlight.saveQuery', label: '☆ Save this query (find it later with Ctrl+P)', contextMenuGroupId: '1_modification', contextMenuOrder: 1, run: () => saveQueryRef.current() });
    editor.addAction({ id: 'rowlight.compare', label: '⇄ Compare with another connection…', contextMenuGroupId: '1_modification', contextMenuOrder: 1.5, run: () => setPicker(true) });
    // Pasting a column of values after "IN (" or "=": quote them and make an IN list.
    editor.onDidPaste(async (e) => {
      if (!smart().pasteList) return;
      const model = editor.getModel();
      if (!model || e.range.isEmpty()) return;
      const pasted = model.getValueInRange(e.range);
      const start = model.getOffsetAt(e.range.getStartPosition());
      const before = model.getValue().slice(Math.max(0, start - 4000), start);
      if (!listPaste(before, pasted)) return;
      // Numbers for a text column (e.g. loan_id VARCHAR) still need quotes: ask the column type.
      let textColumn = false;
      if (allNumbers(pasted)) {
        const version = model.getAlternativeVersionId();
        textColumn = await columnIsText(before).catch(() => false);
        if (model.getAlternativeVersionId() !== version) return; // typed meanwhile: leave the paste as it is
      }
      const r = listPaste(before, pasted, textColumn);
      if (!r) return;
      const from = model.getPositionAt(start - r.replaceBefore);
      const range = new monaco.Range(from.lineNumber, from.column, e.range.endLineNumber, e.range.endColumn);
      // "in (" + paste with no ")" after it yet: close the bracket too.
      const after = model.getValue().slice(model.getOffsetAt(e.range.getEndPosition()), model.getOffsetAt(e.range.getEndPosition()) + 200);
      const text = !r.text.trimStart().startsWith('(') && !r.text.includes(' in (') && !/^in \(|^not in \(/.test(r.text.trim()) && !/^\s*\)/.test(after) ? r.text + ')' : r.text;
      editor.pushUndoStop();
      editor.executeEdits('pasteList', [{ range, text, forceMoveMarkers: true }]);
      editor.pushUndoStop();
      onStatusRef.current(r.note + ' (Ctrl+Z: paste as it was)');
    });
    editor.addAction({ id: 'rowlight.quoteList', label: "Make a list: 'a', 'b', 'c'", contextMenuGroupId: '1_modification', contextMenuOrder: 1.8,
      run: () => {
        const model = editor.getModel();
        const sel = editor.getSelection();
        if (!model || !sel || sel.isEmpty()) { onStatusRef.current('Select the values first (one per line)'); return; }
        const items = pastedList(model.getValueInRange(sel));
        if (!items) { onStatusRef.current('The selection is not a list of values (one per line)'); return; }
        editor.pushUndoStop();
        editor.executeEdits('quoteList', [{ range: sel, text: toSqlList(items), forceMoveMarkers: true }]);
        editor.pushUndoStop();
        onStatusRef.current(`${items.length} values made into a list`);
      } });
    editor.addAction({ id: 'rowlight.jsonPretty', label: 'JSON: format (indent)', contextMenuGroupId: '1_modification', contextMenuOrder: 2, run: () => doFormatRef.current() });
    editor.addAction({ id: 'rowlight.jsonMinify', label: 'JSON: one line', contextMenuGroupId: '1_modification', contextMenuOrder: 3,
      run: () => { const err = minifyJsonInEditor(editor); if (err) setError(err); } });
    onRegister(tab.id, {
      insert(text) {
        const sel = editor.getSelection();
        if (sel) editor.executeEdits('insert', [{ range: sel, text, forceMoveMarkers: true }]);
        editor.focus();
      },
      focus: () => editor.focus(),
      getText: () => model.getValue(),
    });
    // Report edits (debounced) so open tabs can be restored after a restart and files show "unsaved".
    let timer: ReturnType<typeof setTimeout> | undefined;
    let hintTimer: ReturnType<typeof setTimeout> | undefined;
    const scheduleHints = () => { clearTimeout(hintTimer); hintTimer = setTimeout(() => { if (!model.isDisposed()) updateHints(model); }, 500); };
    scheduleHints();
    const unsubMeta = subscribeMeta(scheduleHints);
    const sub = model.onDidChangeContent(() => {
      scheduleHints();
      clearTimeout(timer);
      timer = setTimeout(() => textChangeRef.current(tab.id, model.getValue()), 300);
    });
    editor.onDidDispose(() => { clearTimeout(timer); clearTimeout(hintTimer); unsubMeta(); sub.dispose(); });
    if (tab.autoRun) setTimeout(() => runRef.current(undefined, 'script'), 0);
    return () => {
      onRegister(tab.id, null);
      editor.dispose();
      model.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (active) setTimeout(() => editorRef.current?.focus(), 0);
  }, [active]);

  // Ctrl+R: hide / show the results panel (capture phase, so it also works while the editor has focus).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!activeRef.current || !mod(e) || e.altKey) return;
      // Ctrl+Enter: run the visible tab, wherever the focus is (editor, results grid, DB list...), but not
      // behind an open dialog or while a grid cell is being edited. Ctrl+Shift+Enter: the whole script.
      if (e.key === 'Enter') {
        const t = e.target as HTMLElement | null;
        if (document.querySelector('.modal-backdrop') || t?.closest?.('.grid-cell.editing')) return;
        e.preventDefault(); e.stopPropagation();
        runRef.current(undefined, e.shiftKey ? 'script' : 'cursor');
        return;
      }
      if (e.shiftKey) return;
      if (e.key.toLowerCase() !== 'r') return;
      e.preventDefault(); e.stopPropagation();
      toggleResultsRef.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  useEffect(() => {
    if (session && !db && session.currentDatabase) setDb(session.currentDatabase);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session]);

  /**
   * Runs, in order of preference: `rerunSql`; the selection; with mode "cursor" (Ctrl+Enter) and the setting on,
   * the statement under the cursor; otherwise the whole script. Statements that end at a blank line get their
   * missing ";" (MySQL) so they run as separate statements.
   */
  async function run(rerunSql?: string, mode: RunMode = 'cursor') {
    const editor = editorRef.current;
    if (!editor || running || waitRef.current) return;
    if (!connected && !smart().autoConnect) { setError('Not connected. Connect the connection in the sidebar first.'); return; }
    if (pendingCount && !window.confirm(`Discard ${pendingCount} unsaved change(s) and run the query?`)) return;
    const model = editor.getModel()!;
    const sel = editor.getSelection();
    const split = (text: string) => smartStatements(text, { blankLines: smart().blankLineSplit, dialect: conn.type });
    let sql: string;
    if (rerunSql !== undefined) sql = rerunSql;
    else if (sel && !sel.isEmpty()) sql = model.getValueInRange(sel);
    else if (mode === 'cursor' && smart().runAtCursor) {
      const text = model.getValue();
      const r = statementAt(split(text), model.getOffsetAt(editor.getPosition() ?? { lineNumber: 1, column: 1 }));
      if (!r) return;
      sql = text.slice(r.start, r.end);
      flashRange(editor, model, r.start, r.end);
    } else sql = model.getValue();
    if (!sql.trim()) return;
    // The SQL is fixed now: typing while it connects does not change what runs.
    const opened = !connected;
    if (opened) questionDue.current = true;
    if (opened && !(await connectForRun())) return;
    // A question must not open in a tab that is no longer visible.
    const away = () => {
      if (!opened || activeRef.current) return false;
      onStatus(`Connected to ${conn.name}. “${tab.title}” did not run: it has a question first, press Run there`);
      return true;
    };
    // "where loan_id = :loan": ask for the values first.
    if (smart().params) {
      const names = findParams(sql);
      if (names.length) {
        if (away()) return;
        const values = await askParams(names, sql);
        editor.focus();
        if (!values) return;
        sql = fillParams(sql, values);
      }
    }
    if (conn.type === 'mysql' && smart().blankLineSplit) sql = withSemicolons(sql, split(sql));
    // "a, b, *" is a syntax error in MySQL: send it as "a, b, lads.*"
    let starNote = '';
    if (conn.type === 'mysql' && smart().fixStar) {
      const r = fixBareStars(sql);
      if (r.fixes.length) { sql = r.sql; starNote = ` · * sent as ${r.fixes[0].replacement}`; }
    }
    const ro = sessionRef.current?.readOnly ?? readOnly;
    const risky = !ro && smart().safety ? statementsWithoutWhere(sql, conn.type) : [];
    const question = questionDue.current ? liveQuestion(conn.name, ro, sql, conn.type, risky[0]) : null;
    if (question) {
      if (away()) return;
      const ok = await new Promise<boolean>((resolve) => setAsk({ ...question, resolve }));
      questionDue.current = false;
      editor.focus();
      if (!ok) { onStatus(`Connected to ${conn.name}. Nothing was run`); return; }
    } else if (risky.length) {
      if (away()) return;
      if (!window.confirm(risky[0] + '\n\nRun it anyway?')) return;
    }
    questionDue.current = false;
    setResultsOpen(true); // running always shows the results
    setRunning(true);
    setError(null);
    setNotice(null);
    setFix(null);
    try {
      await restoreDb();
      const r = await unwrap(api.query.run(conn.id, tab.id, sql));
      setResult(r);
      resultAt.current = Date.now();
      if (r.currentDatabase) setDb(r.currentDatabase);
      const failed = r.messages.find((m) => m.error);
      if (failed?.error) { setError(failed.error.message); suggestFix(failed.error.message, failed.sql || sql); }
      setView(r.results.length && !failed ? 0 : 'messages');
      if (!failed) {
        const ref = parseTableRefs(maskSql(sql), db || conn.database, conn.type)[0];
        if (ref) onAutoTitle(baseName(ref.table));
      }
      const rows = r.results.reduce((a, b) => a + b.rows.length, 0);
      onStatus((r.cancelled ? 'Query cancelled' : failed ? 'Query failed' : `${r.results.length ? rows.toLocaleString() + ' rows' : 'Done'} in ${fmtMs(r.totalMs)}`) + starNote + (r.messages.some((m) => m.warnings?.length) ? ' · ⚠ with warnings, see Messages' : ''));
      onHistoryChanged();
    } catch (e) {
      setError(errorText(e));
      if (e instanceof ApiError && e.error.kind === 'not-connected') onStatus('Connection lost');
    } finally {
      setRunning(false);
    }
  }
  runRef.current = run;

  // Commands from the top-bar menu / command palette for the visible tab.
  const tabCmdRef = useRef<(action: string) => void>(() => {});
  tabCmdRef.current = (action: string) => {
    if (action === 'run') run();
    else if (action === 'script') run(undefined, 'script');
    else if (action === 'cancel') cancel();
    else if (action === 'format') doFormatRef.current();
    else if (action === 'saveQuery') saveQueryRef.current();
    else if (action === 'compare') setPicker(true);
    else if (action === 'toggleResults') setResultsOpen(!resultsOpen);
    else if (action === 'share') onShare();
  };
  useEffect(() => {
    const on = (e: Event) => { const d = (e as CustomEvent).detail; if (d?.tabId === tab.id) tabCmdRef.current(d.action); };
    window.addEventListener('rowlight:tab-cmd', on);
    return () => window.removeEventListener('rowlight:tab-cmd', on);
  }, [tab.id]);

  columnIsTextRef.current = async (before: string) => {
    const col = listColumn(before);
    if (!col || !connected) return false;
    const refs = parseTableRefs(before, db || conn.database, conn.type);
    const q = col.qualifier?.toLowerCase();
    const cands = q ? refs.filter((r) => r.qualifier.toLowerCase() === q || r.table.toLowerCase().endsWith(q)) : refs;
    for (const r of cands.slice(-4).reverse()) {
      const cols = await Promise.race([metaCache.columns(conn.id, r.db, r.table), new Promise<never>((_, no) => setTimeout(() => no(new Error('slow')), 2500))]);
      const c = cols.find((x) => x.name.toLowerCase() === col.column.toLowerCase());
      if (c) return isTextType(c.type);
    }
    return false;
  };

  // ---------- ⇄ Compare with another connection ----------
  const partnerId = [conn.compareWith, lastCompare(conn.id)].find((id) => id && id !== conn.id && connections.some((c) => c.id === id && c.type === conn.type));
  const partner = connections.find((c) => c.id === partnerId);
  const runCompareRef = useRef<(otherId: string) => void>(() => {});
  runCompareRef.current = async (otherId: string) => {
    const other = connections.find((c) => c.id === otherId);
    if (!other || running) return;
    if (!connected) { setError('Not connected. Connect the connection in the sidebar first.'); return; }
    let sql = queryForSave().trim();
    if (!sql) { onStatus('Write a query first'); return; }
    const parts = smartStatements(sql, { blankLines: smart().blankLineSplit, dialect: conn.type }).filter((r) => sql.slice(r.start, r.end).trim());
    if (parts.length > 1) { setError('Compare runs one query at a time: put the cursor in one query, or select it.'); return; }
    sql = sql.replace(/;\s*$/, '');
    if (!isReadOnlyQuery(sql)) { setError('Compare only runs SELECT queries, so nothing is changed on either connection.'); return; }
    if (smart().params) {
      const names = findParams(sql);
      if (names.length) { const values = await askParams(names, sql); if (!values) return; sql = fillParams(sql, values); }
    }
    if (conn.type === 'mysql' && smart().fixStar) sql = fixBareStars(sql).sql;
    rememberCompare(conn.id, otherId);
    if (!sessions[otherId]) { onStatus(`Connecting to ${other.name}…`); if (!(await onConnect(otherId))) return; }
    compareSessions.current.add(otherId);
    const useDb = db ? (conn.type === 'mysql' ? 'USE `' + db.replace(/`/g, '``') + '`;\n' : 'USE [' + db.replace(/]/g, ']]') + '];\n') : '';
    const runOn = async (id: string, tabId: string, text: string): Promise<{ table?: { columns: string[]; rows: unknown[][] }; limited?: boolean; error?: string }> => {
      try {
        const r = await unwrap(api.query.run(id, tabId, text));
        const failed = r.messages.find((m) => m.error);
        if (failed?.error) return { error: failed.error.message };
        const rs = r.results[r.results.length - 1];
        if (!rs) return { error: 'The query returned no rows table.' };
        return { table: { columns: rs.columns, rows: rs.rows }, limited: !!rs.limitApplied };
      } catch (e) { return { error: errorText(e) }; }
    };
    setRunning(true); setError(null); setFix(null); setResultsOpen(true);
    const t0 = performance.now();
    try {
      await restoreDb();
      const [ra, rb] = await Promise.all([runOn(conn.id, tab.id, sql), runOn(otherId, tab.id + '~cmp', useDb + sql)]);
      const data: CompareData = {
        aName: conn.name, bName: other.name, sql, a: ra.table ?? null, b: rb.table ?? null,
        aError: ra.error, bError: rb.error, limited: !!(ra.limited || rb.limited), ms: Math.round(performance.now() - t0),
      };
      setCompare(data);
      setView('compare');
      if (data.a && data.b) {
        const c = compareTables(data.a, data.b).counts;
        const n = c.changed + c.onlyA + c.onlyB;
        onStatus(n ? `⇄ ${other.name}: ${c.changed} different, ${c.onlyA} only in ${conn.name}, ${c.onlyB} only in ${other.name}` : `⇄ Same on ${conn.name} and ${other.name} (${c.same} rows)`);
      } else onStatus('Compare failed');
      onHistoryChanged();
    } finally {
      setRunning(false);
    }
  };
  doFormatRef.current = () => {
    if (!editorRef.current) return;
    const err = formatEditor(editorRef.current);
    if (!err) return;
    const fix = suggestCommentFix(editorRef.current);
    if (fix) setCommentFix(fix); else setError(err);
  };

  /** Saves the pending changes of one result (one transaction), then reloads what the save made out of date. */
  async function saveChanges(rs: ResultSet, anyway = false) {
    const e = editsOf(rs);
    const cs = e.changeSet();
    if (!cs || saving || running) return;
    const bad = anyway ? undefined : e.pending.find((p) => p.problems.some((x) => x.stop));
    if (bad) { setError(`Not saved. ${bad.short}: ${bad.problems.find((x) => x.stop)!.text}`); onStatus('Not saved'); return; }
    setSaving(true);
    setError(null);
    setNotice(null);
    let saved: SaveResult;
    try {
      saved = await unwrap(api.edit.save(conn.id, tab.id, cs, smart().saveChecks && !anyway));
    } catch (err) {
      const kind = err instanceof ApiError ? err.error.kind : 'unknown';
      if (kind === 'save-warning') {
        const text = `Not saved, nothing was changed: MySQL would store something else than what you entered.\n${errorText(err)}`;
        setError(text);
        setSaveAnyway({ rs, error: text });
      } else if (kind === 'save-partial') {
        setError(`Save failed, and this table cannot undo (its type has no transactions, e.g. MyISAM): changes before the failed one may already be in the table. Check the table before you save again.\n${errorText(err)}`);
      } else setError('Save failed, nothing was changed: ' + errorText(err));
      onStatus('Not saved: your changes are still here, correct them and save again');
      setSaving(false);
      return;
    }
    const n = saved.rows;
    e.reset();
    onHistoryChanged();
    try {
      const fresh = await reloadAfterSave(rs);
      const hidden = fresh?.edit ? countHidden(saved.newKeys, fresh.edit.columnMap, fresh.rows) : 0;
      if (hidden && saved.showSql) {
        setNotice({
          text: `${saved.inserted === 1 ? 'The new row was' : `All ${saved.inserted} new rows were`} saved. ${hidden === saved.inserted ? (hidden === 1 ? 'It is' : 'They are') : `${hidden} of them ${hidden === 1 ? 'is' : 'are'}`} not in this result, because your query's WHERE or row limit leaves ${hidden === 1 ? 'it' : 'them'} out.`,
          sql: saved.showSql,
        });
      }
      const unsure = saved.inserted > saved.newKeys.length ? `, ${saved.inserted} new. If you do not see them, your query's WHERE or row limit leaves them out` : '';
      onStatus(`Saved: ${n} row(s) changed${unsure}${fresh ? '' : '. Run the query again to see the saved values'}${saved.notes.length ? ` · MySQL: ${saved.notes.join('; ')}` : ''}`);
    } catch (err) {
      // The save itself went through: never report it as failed because the reload did.
      setError(`Saved ${n} row(s), but the result could not be reloaded (run the query again to see the saved values): ` + errorText(err));
    } finally {
      setSaving(false);
    }
  }

  /**
   * Re-reads the saved result, and other results of the same table without unsaved edits, by running ONLY their own
   * SELECT. Never the whole script: it may contain UPDATE / INSERT / DELETE that must not run a second time.
   * Returns the saved result as it is now; null when its statement is not a pure read, so it was left as it is.
   */
  async function reloadAfterSave(saved: ResultSet): Promise<ResultSet | null> {
    let now: ResultSet | null = null;
    const sameTable = (x: ResultSet) => !!x.edit && x.edit.database === saved.edit!.database && x.edit.table === saved.edit!.table;
    const targets = (result?.results ?? []).filter((x) => x === saved || (sameTable(x) && !editsOf(x).pending.length));
    for (const old of targets) {
      if (!old.sql || !isReadOnlyQuery(old.sql)) { if (old === saved) return null; continue; }
      await restoreDb();
      const r = await unwrap(api.query.run(conn.id, tab.id, old.sql));
      const failed = r.messages.find((m) => m.error)?.error;
      if (failed) throw new Error(failed.message);
      const fresh = r.results[old.setIndex ?? 0];
      if (!fresh) throw new Error('the query returned no result');
      // The tab's database may have been switched since: never show another table's rows as the saved ones.
      if (fresh.edit?.database !== old.edit?.database || fresh.edit?.table !== old.edit?.table) throw new Error('it now reads another table');
      if (old === saved) now = fresh;
      setResult((cur) => (cur ? { ...cur, results: cur.results.map((x) => (x === old ? fresh : x)) } : cur));
    }
    return now;
  }

  /** Finds likely intended names for an "Unknown column / table" error (offline, from the metadata cache). */
  async function suggestFix(message: string, failedSql: string) {
    if (!smart().didYouMean) return;
    const missing = parseMissingName(message);
    if (!missing) return;
    try {
      const refs = parseTableRefs(failedSql, dbRef.current, conn.type);
      let candidates: string[] = [];
      if (missing.kind === 'column') {
        const q = missing.qualifier?.toLowerCase();
        const targets = q ? refs.filter((r) => r.qualifier.toLowerCase() === q || baseName(r.table).toLowerCase() === q) : refs;
        for (const r of targets.length ? targets : refs) candidates.push(...(await metaCache.columns(conn.id, r.db, r.table).catch(() => [])).map((c) => c.name));
      } else {
        const dbName = missing.qualifier && conn.type === 'mysql' ? missing.qualifier : dbRef.current;
        if (dbName) candidates = (await metaCache.tables(conn.id, dbName).catch(() => [])).map((t) => baseName(t.name));
      }
      const options = closestNames(missing.name, candidates);
      if (options.length) setFix({ missing, options, sql: failedSql });
    } catch { /* no suggestion */ }
  }

  /** Replaces the misspelled name in the editor (one undo step) and runs the query again. */
  function applyFix(name: string) {
    const editor = editorRef.current;
    const model = editor?.getModel();
    if (!editor || !model || !fix) return;
    const text = model.getValue();
    const at = text.indexOf(fix.sql);
    const next = at >= 0
      ? text.slice(0, at) + replaceName(fix.sql, fix.missing, name) + text.slice(at + fix.sql.length)
      : replaceName(text, fix.missing, name);
    editor.pushUndoStop();
    editor.executeEdits('did-you-mean', [{ range: model.getFullModelRange(), text: next }]);
    editor.pushUndoStop();
    setFix(null);
    setError(null);
    onStatus(`Replaced ${fix.missing.name} with ${name}`);
    const fixed = at >= 0 ? replaceName(fix.sql, fix.missing, name) : undefined;
    setTimeout(() => runRef.current(fixed, 'script'), 0);
  }

  const previewSql = (cs: import('../../shared/types').ChangeSet, layout?: 'insert') => unwrap(api.edit.preview(conn.id, cs, layout));

  async function cancel() {
    if (waitRef.current) {
      waitRef.current.off = true;
      waitRef.current = null;
      setWaiting(false);
      onStatus(`Stopped: the query will not run on ${conn.name}`);
      return;
    }
    await api.query.cancel(conn.id, tab.id);
    onStatus('Cancelling…');
  }

  async function changeDb(next: string) {
    try {
      await unwrap(api.query.useDatabase(conn.id, tab.id, next));
      dbLost.current = false;
      setDb(next);
      metaCache.tables(conn.id, next).catch(() => {});
    } catch (e) {
      setError(errorText(e));
    }
  }

  function startSplit(e: React.MouseEvent) {
    e.preventDefault();
    const startY = e.clientY;
    const startH = editorH;
    const move = (ev: MouseEvent) => setEditorH(Math.max(80, Math.min(window.innerHeight - 200, startH + ev.clientY - startY)));
    const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  }

  const dbs = metaCache.peekDatabases(conn.id) ?? (db ? [db] : []);
  const readOnly = session?.readOnly ?? conn.readOnly;
  const current = typeof view === 'number' ? result?.results[view] : undefined;
  const stacked = layout === 'stacked';
  const pinView = typeof view === 'object' ? pins.find((p) => p.id === view.pin) : undefined;
  function unpin(id: number) {
    setPins((list) => list.filter((p) => p.id !== id));
    setFoldedPins((l) => l.filter((x) => x !== id));
    if (pinView?.id === id || (!result?.results.length && pins.length === 1)) setView(result?.results.length ? 0 : 'messages');
  }
  // Stacked: pins on top, new results below. A pin whose result is still on screen is not shown twice.
  const stackPins = pins.filter((p) => !result?.results.includes(p.source));
  const pinTitle = (p: PinnedResult) => `Pinned result, run at ${pinTime(p.at)}\n${p.rs.rows.length.toLocaleString()} rows${p.rs.limitApplied ? ' (row limit)' : ''}\n\n${(p.rs.sql ?? '').slice(0, 1500)}`;
  const pinInfo = (p: PinnedResult) => (
    <>
      <Icon name="pinned" /><b className="pin-label">{p.label}</b>
      <span className="muted pin-when">run at {pinTime(p.at)} · {p.rs.rows.length.toLocaleString()} rows{p.rs.limitApplied ? ' (row limit)' : ''}</span>
    </>
  );
  const pinGrid = (p: PinnedResult) => (
    <ResultsGrid
      key={'pin' + p.id}
      columns={p.rs.columns}
      rows={p.rs.rows}
      resetKey={p.rs}
      exportName={`${conn.name}_${p.label}_${pinTime(p.at).replace(/:/g, '')}`}
      onStatus={onStatus}
      editNote="Pinned: view only"
      sql={p.rs.sql}
      dialect={conn.type}
      onOpenSql={onOpenSql}
    />
  );
  const pinProps = (rs: ResultSet, i: number) => {
    const existing = pins.find((p) => p.source === rs);
    return {
      pinned: !!existing,
      onPin: () => {
        if (existing) { unpin(existing.id); onStatus('Unpinned'); return; }
        const ref = rs.sql ? parseTableRefs(maskSql(rs.sql), db || conn.database, conn.type)[0] : undefined;
        const label = ref ? baseName(ref.table) : 'Result';
        const next = addPin(pins, rs, label, resultAt.current, rs.limitApplied && paging[i]?.hasMore !== false);
        if (!next) { onStatus(`${MAX_PINS} results are pinned already. Unpin one first.`); return; }
        setPins(next);
        onStatus(`Pinned “${label}”: ${stacked ? 'it stays on top when you run the next query' : 'it stays in its own tab until you close it'}` + (editsOf(rs).pending.length ? '. Changes you have not saved are not in it' : ''));
      },
    };
  };
  function changeLayout(l: ResultLayout) {
    setLayout(l);
    try { localStorage.setItem(LAYOUT_KEY, l); } catch { /* ignore */ }
    if (typeof view === 'number' || typeof view === 'object') setView(result?.results.length || (l === 'stacked' && pins.length) ? 0 : 'messages');
  }
  const totalRows = result?.results.reduce((a, b) => a + b.rows.length, 0) ?? 0;
  // UPDATE / DELETE / INSERT: the header shows "29 rows affected", not "0 rows".
  const affectedRows = result?.messages.some((m) => m.affectedRows !== undefined)
    ? result.messages.reduce((a, m) => a + (m.affectedRows ?? 0), 0) : undefined;

  return (
    <div className="query-tab" style={{ display: active ? 'flex' : 'none' }}>
      {saving2 !== null && <SaveQueryDialog sql={saving2} connName={conn.name} savedId={tab.savedId} onSaved={(q) => onLinkSaved?.(q.id, q.name)} onStatus={onStatus} onClose={() => { setSavingQuery(null); editorRef.current?.focus(); }} />}
      {commentFix && (
        <div className="modal-backdrop">
          <div className="modal wide" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setCommentFix(null); editorRef.current?.focus(); } }}>
            <h3>The line breaks are missing</h3>
            <p>A <code>--</code> comment goes on to the end of its line. Here that hides the rest of the query, so it cannot be formatted or run.
              Rowlight put the line breaks back where the comments most likely ended. <b>Check that only these parts are comments:</b></p>
            <ul className="comment-fix-list">{commentFix.comments.map((c, i) => <li key={i}><code>{c}</code></li>)}</ul>
            <textarea className="value-viewer sql-gen comment-fix-sql" readOnly value={commentFix.text} />
            <div className="modal-actions">
              <span className="muted small">Ctrl+Z in the editor undoes it.</span>
              <span className="spacer" />
              <button onClick={() => { setCommentFix(null); editorRef.current?.focus(); }}>Cancel</button>
              <button className="primary" autoFocus onClick={() => { if (editorRef.current) applyCommentFix(editorRef.current, commentFix); setCommentFix(null); setError(null); }}>Fix and format</button>
            </div>
          </div>
        </div>
      )}
      {picker && <ComparePicker self={conn} connections={connections} connected={sessions}
        onClose={() => { setPicker(false); editorRef.current?.focus(); }}
        onPick={(id) => { setPicker(false); runCompareRef.current(id); }} />}
      {ask && <ConfirmDialog title={ask.title} text={ask.text} okText={ask.okText} danger
        onOk={() => { setAsk(null); ask.resolve(true); }} onCancel={() => { setAsk(null); ask.resolve(false); }} />}
      {paramAsk && <ParamsDialog names={paramAsk.names} textNames={paramAsk.textNames} onDone={(v) => { paramAsk.resolve(v); setParamAsk(null); }} />}
      <div className={'toolbar' + (colorOf(conn) ? ' colored' : '')}
        style={{ ['--conn-color' as string]: colorOf(conn) } as React.CSSProperties}>
        <button className="primary" onClick={() => run()} disabled={button.disabled}
          title={(connected ? '' : `Not connected. Connects to ${conn.name} first.\n`) + (smart().runAtCursor ? 'Run the selection, or the statement under the cursor (Ctrl+Enter)' : 'Run the selection, or the whole script (Ctrl+Enter)')}><Icon name="play" /><span>{button.label}</span></button>
        {smart().runAtCursor && (
          <button className="icon-btn" onClick={() => run(undefined, 'script')} disabled={button.disabled} title="Run the whole script (Ctrl+Shift+Enter)"><Icon name="runAll" /></button>
        )}
        <button className="icon-btn" onClick={cancel} disabled={!running && !waiting} title="Cancel the running query"><Icon name="stop" /></button>
        <label className="limit-select" title="How many rows a SELECT returns at first (more load when you scroll, or with “All rows”). Applies to every tab.">Rows
          <select value={rowLimit} onChange={(e) => {
            const n = Number(e.target.value);
            if (n === 0 && !window.confirm('Return ALL rows of every SELECT?\n\nOn big tables this can be millions of rows: slow, and heavy for the database and this PC. You can also keep a limit and click “All rows” on one result when you need it.')) return;
            onRowLimit(n);
            onStatus(n ? `Rows per SELECT: ${n.toLocaleString()} (all tabs)` : 'Rows per SELECT: all (no limit, all tabs)');
          }}>
            {[...new Set([...LIMIT_CHOICES, rowLimit])].sort((a, b) => (a || Infinity) - (b || Infinity)).map((n) => <option key={n} value={n}>{n ? n.toLocaleString() : 'All'}</option>)}
          </select>
        </label>
        <span className="tb-sep" />
        <button className="icon-btn" onClick={() => doFormatRef.current()} title="Format the selection, or the whole script (Ctrl+Shift+F)"><Icon name="wand" /></button>
        <button className="icon-btn" onClick={() => saveQueryRef.current()} title="Save the query under the cursor (or the selection) with a name. Ctrl+P finds it again."><Icon name="starEmpty" /></button>
        <label className="db-select" title="Database for this tab"><Icon name="database" />
          <select value={db} onChange={(e) => changeDb(e.target.value)} disabled={!connected || running}
            // Opening the list loads it if it is missing (or failed before) - never just "(none)".
            onMouseDown={() => { if (connected && !metaCache.peekDatabases(conn.id)) metaCache.databases(conn.id, true).catch(() => {}); }}
            onFocus={() => { if (connected && !metaCache.peekDatabases(conn.id)) metaCache.databases(conn.id, true).catch(() => {}); }}
            title={metaCache.peekDbError(conn.id) ? 'Could not load databases: ' + metaCache.peekDbError(conn.id) : 'Database for this tab'}>
            {!db && <option value="">{connected && metaCache.isLoadingDatabases(conn.id) ? 'Loading databases…' : '(none)'}</option>}
            {dbs.map((d) => <option key={d} value={d}>{d}</option>)}
            {connected && !metaCache.peekDatabases(conn.id) && metaCache.peekDbError(conn.id) && (
              <option value="" disabled>⚠ could not load databases (click again to retry)</option>
            )}
          </select>
        </label>
        <button className={'ro-toggle ' + (readOnly ? 'on' : 'off')} onClick={onToggleReadOnly}
          title={readOnly ? 'Read-only: writes and DDL are blocked. Click to allow writes.' : 'Writes allowed. Click to switch to read-only.'}>
          <Icon name={readOnly ? 'lock' : 'warning'} /><span>{readOnly ? 'Read-only' : 'Writes allowed'}</span>
        </button>
        {partner && (
          <span className="split-btn">
            <button onClick={() => runCompareRef.current(partner.id)} disabled={running || !connected}
              title={`Run the query under the cursor on ${conn.name} and ${partner.name} and show the differences (SELECT only)`}><Icon name="compare" /><span>{partner.name}</span></button>
            <button onClick={() => setPicker(true)} disabled={running || !connected} title="Compare with another connection…"><Icon name="chevronDown" /></button>
          </span>
        )}
        {running && <span className="spinner">Running…</span>}
        <span className="spacer" />
        {shared && <button className="share-btn on" onClick={onShare} title="Shared with Claude (read-only, local only). Click to manage."><Icon name="sparkle" /><span>Shared</span></button>}
        <span className="menu-anchor right">
          <MenuButton className="icon-btn" title="More actions" items={[
            { label: 'Run the whole script', hint: 'Ctrl+Shift+Enter', icon: 'runAll', disabled: button.disabled, onClick: () => run(undefined, 'script') },
            { label: 'Format', hint: 'Ctrl+Shift+F', icon: 'wand', onClick: () => doFormatRef.current() },
            { label: 'Save this query…', icon: 'starEmpty', onClick: () => saveQueryRef.current() },
            { label: 'Compare with another connection…', icon: 'compare', disabled: running || !connected, onClick: () => setPicker(true) },
            { label: shared ? 'Shared with Claude: manage…' : 'Share with Claude…', icon: 'sparkle', disabled: !connected, onClick: onShare, sep: true },
            { label: (resultsOpen ? 'Hide' : 'Show') + ' results', hint: 'Ctrl+R', icon: 'layout', onClick: () => setResultsOpen(!resultsOpen), sep: true },
          ]}><Icon name="kebab" /></MenuButton>
        </span>
      </div>
      <div className="editor-host" ref={hostRef} style={resultsOpen ? { height: editorH } : { flex: 1 }} />
      {resultsOpen && <div className="splitter" onMouseDown={startSplit} title="Drag to resize" />}
      <div className={'results' + (resultsOpen ? '' : ' collapsed')}>
        <div className="result-tabs">
          {stacked ? (
            (!!result?.results.length || pins.length > 0) && (
              <button className={typeof view === 'number' ? 'active' : ''} onClick={() => setView(0)}>
                Results <span className="muted">({result?.results.length ?? 0}{pins.length ? ` + ${pins.length} pinned` : ''})</span>
              </button>
            )
          ) : result?.results.map((rs, i) => (
            <button key={i} className={view === i ? 'active' : ''} onClick={() => setView(i)} title={rs.sql}>
              Result {i + 1} <span className="muted">({rs.rows.length.toLocaleString()}{rs.limitApplied && paging[i]?.hasMore !== false ? ', more available' : ''})</span>
            </button>
          ))}
          {compare && <button className={view === 'compare' ? 'active' : ''} onClick={() => setView('compare')} title={compare.sql}>⇄ Compare</button>}
          <button className={view === 'messages' ? 'active' : ''} onClick={() => setView('messages')}>Messages</button>
          <span className="spacer" />
          {!stacked && pins.length > 0 && pins.length < 3 && (
            <span className={'pin-tabs' + (pins.length === 2 ? ' two' : '')}>
              {pins.map((p) => (
                <span key={p.id} className={'pin-tab' + (pinView?.id === p.id ? ' active' : '')} onAuxClick={(e) => e.button === 1 && unpin(p.id)}>
                  <button onClick={() => setView({ pin: p.id })} title={pinTitle(p)}>
                    <Icon name="pinned" /><span className="pin-label">{p.label}</span> <span className="muted">{pinTime(p.at)}</span>
                  </button>
                  <button className="pin-close" onClick={() => unpin(p.id)} title="Unpin: close this result" aria-label={`Unpin ${p.label}`}>×</button>
                </span>
              ))}
            </span>
          )}
          {!stacked && pins.length >= 2 && ( /* with two: only when the panel is too narrow for two tabs (styles.css) */
            <span className={'pin-menu' + (pins.length === 2 ? ' two' : '')}>
              <MenuButton className={pinView ? 'active' : ''} title="Pinned results"
                items={pins.map((p) => ({ label: p.label, hint: `${pinTime(p.at)} · ${p.rs.rows.length.toLocaleString()} rows`, icon: p.id === pinView?.id ? 'check' as const : 'pinned' as const, onClick: () => setView({ pin: p.id }) }))}>
                <Icon name="pinned" /> {pins.length} pinned ▾
              </MenuButton>
            </span>
          )}
          {!pinView && result && (
            <span className="muted small">
              {result.cancelled ? 'Cancelled · ' : ''}{!result.results.length && affectedRows !== undefined
                ? `${affectedRows.toLocaleString()} row${affectedRows === 1 ? '' : 's'} affected`
                : `${totalRows.toLocaleString()} rows`} · {fmtMs(result.totalMs)}
              {!stacked && current?.limitApplied && typeof view === 'number' && paging[view]?.hasMore !== false ? ' · row limit, more available' : ''}
            </span>
          )}
          <button className="results-toggle" onClick={() => setResultsOpen(!resultsOpen)}
            title={resultsOpen ? 'Hide the results panel (Ctrl+R)' : 'Show the results panel (Ctrl+R)'}>{resultsOpen ? '▾ Hide' : '▴ Show'}</button>
          <span className="layout-switch" title="Show several results as tabs, or one below the other (like SSMS)">
            <button className={!stacked ? 'active' : ''} onClick={() => changeLayout('tabs')}>⧉ Tabs</button>
            <button className={stacked ? 'active' : ''} onClick={() => changeLayout('stacked')}>☰ Stacked</button>
          </span>
        </div>
        {resultsOpen && error && !pinView && (
          <div className="error-banner">
            {error}
            {saveAnyway?.error === error && pendingResults.some((x) => x.rs === saveAnyway.rs) && (
              <div className="did-you-mean">
                Correct the value and save again, or <button className="fix-btn" disabled={saving || running || readOnly} title="Save exactly this, and accept what MySQL makes of it" onClick={() => saveChanges(saveAnyway.rs, true)}>Save anyway</button>
              </div>
            )}
            {fix && (
              <div className="did-you-mean">
                Did you mean{' '}
                {fix.options.map((o, i) => (
                  <React.Fragment key={o}>{i > 0 && ' or '}
                    <button className="fix-btn" title={`Replace ${fix.missing.name} with ${o} and run again`} onClick={() => applyFix(o)}>{o}</button>
                  </React.Fragment>
                ))}?
                <span className="muted small"> (click to fix and run again)</span>
              </div>
            )}
          </div>
        )}
        {resultsOpen && notice && !pinView && (
          <div className="notice-banner">
            <span>{notice.text}</span>
            <button onClick={() => { onOpenSql(notice.sql, true); setNotice(null); }} title={notice.sql.slice(0, 1500)}>{'Show the new rows'}</button>
            <button className="link" onClick={() => setNotice(null)}>Close</button>
          </div>
        )}
        <div className="result-body" style={resultsOpen ? undefined : { display: 'none' }}>
          <ErrorBoundary label="results grid" onReset={resetAllEdits}>
          {pinView ? (
            <div className="pin-view">
              <div className="stacked-head pinned">
                {pinInfo(pinView)}
                <span className="pin-note">not your latest query</span>
                <span className="spacer" />
                <button onClick={() => setView(result?.results.length ? 0 : 'messages')}>Back to results</button>
                <button onClick={() => unpin(pinView.id)}>Unpin</button>
              </div>
              {pinGrid(pinView)}
            </div>
          ) : view === 'compare' && compare ? (
            <CompareView key={compare.sql + compare.ms} data={compare} onStatus={onStatus} />
          ) : stacked && typeof view === 'number' && (!!result?.results.length || stackPins.length > 0) ? (
            <div className="stacked" ref={stackRef}>
              {stackPins.map((p) => {
                const folded = foldedPins.includes(p.id);
                return (
                  <div key={'pin' + p.id} className={'stacked-item pinned' + (folded ? ' folded' : '')} style={folded ? undefined : { height: Math.min(260, stackedHeight(p.rs.rows.length) + 30) }}>
                    <div className="stacked-head pinned" title={pinTitle(p)}>
                      <button className="pin-fold" onClick={() => setFoldedPins((l) => (folded ? l.filter((x) => x !== p.id) : [...l, p.id]))}
                        title={folded ? 'Show the rows' : 'Fold to one line'} aria-expanded={!folded}><Icon name={folded ? 'chevronRight' : 'chevronDown'} /></button>
                      {pinInfo(p)}
                      <code className="stacked-sql">{(p.rs.sql ?? '').replace(/\s+/g, ' ')}</code>
                      <button className="pin-close" onClick={() => unpin(p.id)} title="Unpin: close this result" aria-label={`Unpin ${p.label}`}>×</button>
                    </div>
                    <div className="pin-body" style={folded ? { display: 'none' } : undefined}>{pinGrid(p)}</div>
                  </div>
                );
              })}
              {result?.results.map((rs, i) => (
                <div key={i} className={'stacked-item' + (i === 0 ? ' first-new' : '')}
                  style={result.results.length === 1 ? (stackPins.length ? { flex: `1 0 ${Math.min(240, stackedHeight(rs.rows.length) + 30)}px` } : { flex: 1 }) : { height: stackedHeight(rs.rows.length) }}>
                  {(result.results.length > 1 || stackPins.length > 0) && <div className="stacked-head">
                    <b>{result.results.length > 1 ? `Result ${i + 1}` : 'Latest result'}</b>
                    <span className="muted">{rs.rows.length.toLocaleString()} rows{rs.limitApplied && paging[i]?.hasMore !== false ? ' · row limit, more available' : ''}</span>
                    {rs.sql && <code className="stacked-sql" title={rs.sql}>{rs.sql.replace(/\s+/g, ' ')}</code>}
                  </div>}
                  <ResultsGrid
                    columns={rs.columns}
                    rows={editsOf(rs).rows}
                    resetKey={rs}
                    exportName={`${conn.name}_${tab.title}_${i + 1}`}
                    onStatus={onStatus}
                    edit={editsOf(rs).api}
                    canEdit={!readOnly}
                    editNote={editNote(rs, readOnly)}
                    hasMore={paging[i]?.hasMore}
                    loadingMore={paging[i]?.loading}
                    pageSize={rs.pageLimit}
                    onLoadMore={() => loadMore(i)}
                    onLoadAll={() => loadAll(i)}
                    {...pinProps(rs, i)}
                    sql={rs.sql}
                    dialect={conn.type}
                    onPreviewSql={previewSql}
                    onOpenSql={onOpenSql}
                  />
                </div>
              ))}
            </div>
          ) : current ? (
            <ResultsGrid
              columns={current.columns}
              rows={editsOf(current).rows}
              resetKey={current}
              exportName={`${conn.name}_${tab.title}`}
              onStatus={onStatus}
              edit={editsOf(current).api}
              canEdit={!readOnly}
              editNote={editNote(current, readOnly)}
              hasMore={typeof view === 'number' ? paging[view]?.hasMore : false}
              loadingMore={typeof view === 'number' ? paging[view]?.loading : false}
              pageSize={current.pageLimit}
              onLoadMore={() => typeof view === 'number' && loadMore(view)}
              onLoadAll={() => typeof view === 'number' && loadAll(view)}
              {...pinProps(current, view as number)}
              sql={current.sql}
              dialect={conn.type}
              onPreviewSql={previewSql}
              onOpenSql={onOpenSql}
            />
          ) : view === 'messages' && result ? (
            <div className={'messages' + (result.messages.length === 1 ? ' single' : '')}>
              {result.messages.map((m, i) => (
                <div key={i} className={'message ' + (m.error ? 'err' : 'ok')}>
                  <div className="msg-head">
                    <span>{m.error ? '✖' : '✔'}</span>
                    {writeSummary(m.sql) && <b className="msg-what">{writeSummary(m.sql)}</b>}
                    {m.affectedRows !== undefined && <b className="msg-affected">{m.affectedRows.toLocaleString()} row{m.affectedRows === 1 ? '' : 's'} affected</b>}
                    {m.rowCount !== undefined && <span>{m.rowCount.toLocaleString()} rows</span>}
                    <span>{fmtMs(m.durationMs)}</span>
                    <span className="spacer" />
                    <CopyButton className="link small" copy={m.sql}>Copy SQL</CopyButton>
                  </div>
                  {/* the whole statement, from its first line (no cut at 800 characters) */}
                  <pre className="msg-sql">{m.sql}</pre>
                  {m.note && <div className="msg-note">{m.note}</div>}
                  {m.warnings?.map((w, k) => <div key={k} className="msg-note">⚠ {w}</div>)}
                  {m.error && <div className="msg-err">{m.error.message}</div>}
                </div>
              ))}
            </div>
          ) : (
            <div className="muted pad">
              Ctrl+Enter runs the selection (or the whole script). Ctrl+E opens a new tab.
              {readOnly ? ' Read-only mode: INSERT/UPDATE/DELETE/DDL are blocked.' : ''}
            </div>
          )}
          </ErrorBoundary>
        </div>
        {pendingCount > 0 && (
          <div className="pending">
            {pendingResults.map(({ rs, i, e }) => (
              <div key={i} className="pending-group">
                <div className="pending-head">
                  <strong>{result!.results.length > 1 ? `Result ${i + 1}: ` : ''}{e.pending.length} pending change{e.pending.length === 1 ? '' : 's'}</strong>
                  <span className="muted small">&nbsp;to {rs.edit?.database}.{rs.edit?.table}. Nothing is written until you click Save (one transaction).</span>
                  <span className="spacer" />
                  <button className="link" onClick={() => setShowSql((v) => !v)}>{showSql ? 'Hide SQL' : 'Show SQL'}</button>
                  <CopyButton className="link" title="Copy the INSERT / UPDATE / DELETE statements of these changes (nothing is run)" copy={async () => {
                    const cs = e.changeSet();
                    if (!cs) throw new Error('There are no changes to copy.');
                    await copyText((await unwrap(api.edit.preview(conn.id, cs))).join('\n'));
                    onStatus(`Copied the SQL of ${e.pending.length} pending change${e.pending.length === 1 ? '' : 's'}`);
                  }}>Copy SQL</CopyButton>
                  <button onClick={() => e.reset()} disabled={saving}>Revert all</button>
                  <button className="primary" onClick={() => saveChanges(rs)} disabled={saving || running || readOnly}
                    title={readOnly ? 'Turn off Read-only to save' : 'Save the changes of this result in one transaction'}>{saving ? 'Saving…' : 'Save'}</button>
                </div>
                <div className="pending-list">
                  {showSql
                    ? <pre className="pending-sql">{(sqlPreview[i] ?? []).join('\n')}</pre>
                    : e.pending.map((p, k) => (
                      <div key={k} className={'pending-item ' + p.kind}>
                        <span className="kind">{p.kind.toUpperCase()}</span>
                        <span className="label" title={p.label}>{p.label}</span>
                        {p.problems.length > 0 && <span className={'pending-problem' + (p.problems.some((x) => x.stop) ? ' stop' : '')} title={p.problems.map((x) => x.text).join('\n')}>⚠ {p.problems[0].text}{p.problems.length > 1 ? ` (+${p.problems.length - 1})` : ''}</span>}
                        <button className="link" onClick={() => e.revert(p)} title="Revert this change">↺ revert</button>
                      </div>
                    ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function editNote(current: ResultSet, readOnly: boolean): string {
  if (!current.edit) return current.editBlocked ? 'Not editable: ' + current.editBlocked : '';
  if (readOnly) return 'Read-only: turn it off to edit';
  return `✎ Editable · ${current.edit.table} · double-click a cell`;
}

function fmtMs(ms: number): string {
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(2)} s`;
}

/** "UPDATE financialForms.putb_x ap" / "DELETE FROM t" / "INSERT INTO t": what a write statement touched. */
function writeSummary(sql: string): string | null {
  const s = sql.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(--|#)[^\n]*/g, ' ').trim();
  const m = /^(UPDATE)\s+([`\w$.\[\]"]+)/i.exec(s) ?? /^(DELETE)\s+(?:\w+\s+)?FROM\s+([`\w$.\[\]"]+)/i.exec(s)
    ?? /^(INSERT|REPLACE)\s+(?:IGNORE\s+)?INTO\s+([`\w$.\[\]"]+)/i.exec(s) ?? /^(TRUNCATE)\s+(?:TABLE\s+)?([`\w$.\[\]"]+)/i.exec(s);
  return m ? `${m[1].toUpperCase()} ${m[2]}` : null;
}
