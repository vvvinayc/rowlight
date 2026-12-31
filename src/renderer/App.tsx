// App shell: sidebar, query tabs, history panel, dialogs and global shortcuts.

import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { ConnectionConfig, McpShareInfo, Secrets, SessionInfo, Settings, SshProfile, SshPromptRequest } from '../shared/types';
import { defaultReadOnlyForName, DEFAULT_SELECT_LIMIT } from '../shared/defaults';
import { getThemePref, setThemePref, type ThemePref } from './theme';
import { api, ApiError, errorText, unwrap } from './api';
import { mod } from './platform';
import { metaCache } from './metaCache';
import { Sidebar } from './components/Sidebar';
import { TabBar } from './components/TabBar';
import { copyText, setCopySettings } from './clipboard';
import { ClaudeUsageDialog } from './components/ClaudeUsageDialog';
import { ClaudeRunning } from './components/ClaudeRunning';
import { cleanClaudeLimit } from '../shared/claudeLimit';
import { addClosed, forConnections, readClosed, type ClosedTab } from '../shared/closedTabs';
import { tabsToOpen, type MoveData } from '../shared/moveFile';
import { importSaved, listSaved } from './savedQueries';
import { MoveDialog } from './components/MoveDialog';
import { nextConnectionTab, nextTab, tabAfterClose } from '../shared/tabGroups';
import { ConnectionDialog } from './components/ConnectionDialog';
import { QueryTab, type EditorHandle, type TabState } from './components/QueryTab';
import { HistoryPanel } from './components/HistoryPanel';
import { SavedQueriesDialog } from './components/SavedQueries';
import { CommandPalette, type Command } from './components/CommandPalette';
import { Icon, MenuButton, type MenuItem } from './components/Icon';
import { getPrivate, setPrivate } from './privateStore';
import { autoFolder } from '../shared/folders';
import { ShortcutsDialog } from './components/ShortcutsDialog';
import { invalidateUsage, setSmartSettings, smart } from './smart';
import { ConfirmDialog, PasswordPrompt, SettingsDialog, SshPromptDialog, type PromptNeeds } from './components/Dialogs';
import { SshProfilesDialog } from './components/SshProfilesDialog';
import { UpdateBar } from './components/UpdateBar';
import { ShareDialog } from './components/ShareDialog';
import { ExportDialog, ImportDialog } from './components/TransferDialogs';
import { TableDetailsDialog } from './components/TableDetailsDialog';
import type { ImportPreview } from './api';

const ERROR_TITLES: Record<string, string> = {
  'ssh-auth': 'SSH login failed',
  'ssh-unreachable': 'SSH bastion unreachable',
  'ssh-hostkey': 'SSH host key changed',
  'ssh-key': 'SSH key problem',
  'ssh-forward': 'Bastion cannot reach the database',
  'db-auth': 'Database login failed',
  'db-unreachable': 'Database unreachable',
  'db-unknown-database': 'Unknown database',
};

const TABS_KEY = 'app.openTabs';
const CLOSED_KEY = 'app.closedTabs';
interface PersistedTabs {
  active: string | null;
  tabs: { id: string; connId: string; title: string; filePath?: string; sql: string; savedSql?: string; named?: 'user' | 'auto'; savedId?: string }[];
}
const baseName = (p: string) => p.split(/[\\/]/).pop() ?? p;

let tabCounter = 0;
const newTabId = () => `tab-${Date.now()}-${++tabCounter}`;

export function App() {
  const [connections, setConnections] = useState<ConnectionConfig[]>([]);
  const [sessions, setSessions] = useState<Record<string, SessionInfo>>({});
  const [connecting, setConnecting] = useState<Record<string, boolean>>({});
  const [activeConnId, setActiveConnId] = useState<string | null>(null);
  const [tabs, setTabs] = useState<TabState[]>([]);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const [editing, setEditing] = useState<ConnectionConfig | 'new' | null>(null);
  const [newFolder, setNewFolder] = useState<string | undefined>(undefined);
  const [pwPrompt, setPwPrompt] = useState<{ conn: ConnectionConfig; needs: PromptNeeds; quiet?: boolean; then?: () => void; done(info: SessionInfo | null): void } | null>(null);
  const [profiles, setProfiles] = useState<SshProfile[]>([]);
  const [profilesDialog, setProfilesDialog] = useState<{ selectId?: string } | null>(null);
  const reloadProfiles = useCallback(async () => { setProfiles(await unwrap(api.ssh.profiles())); }, []);
  const [sshPrompts, setSshPrompts] = useState<SshPromptRequest[]>([]);
  const [confirm, setConfirm] = useState<{ title: string; text: string; danger?: boolean; okText?: string; onOk: () => void } | null>(null);
  const [alert, setAlert] = useState<{ title: string; text: string } | null>(null);
  const [settings, setSettings] = useState<Settings>({ selectLimit: DEFAULT_SELECT_LIMIT });
  const [showSettings, setShowSettings] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [showSaved, setShowSaved] = useState(false);
  const [showPalette, setShowPalette] = useState(false);
  const [renaming, setRenaming] = useState<{ id: string; text: string } | null>(null);
  // Connections panel on the left: hide / show with the ☰ button or Ctrl+B (remembered).
  const [sidebarOpen, setSidebarOpen] = useState(() => { try { return localStorage.getItem('rowlight.sidebarOpen') !== '0'; } catch { return true; } });
  useEffect(() => { try { localStorage.setItem('rowlight.sidebarOpen', sidebarOpen ? '1' : '0'); } catch { /* ignore */ } }, [sidebarOpen]);
  const [historyVersion, setHistoryVersion] = useState(0);
  useEffect(() => { invalidateUsage(); }, [historyVersion]); // re-learn tables / columns / joins from the new history
  const [status, setStatus] = useState('Ready');
  const [zoomPct, setZoomPct] = useState(100);
  useEffect(() => api.on('zoom:changed', ({ percent }) => setZoomPct(percent)), []);
  const [theme, setTheme] = useState<ThemePref>(getThemePref());
  const THEME_NEXT: Record<ThemePref, ThemePref> = { system: 'light', light: 'dark', dark: 'system' };
  const THEME_LABEL: Record<ThemePref, string> = { system: '🖥 System', light: '☀ Light', dark: '🌙 Dark' };
  const changeTheme = (t: ThemePref) => { setThemePref(t); setTheme(t); };
  const [shares, setShares] = useState<Record<string, McpShareInfo>>({});
  const [shareFor, setShareFor] = useState<string | null>(null);
  const [showClaude, setShowClaude] = useState(false);
  const [historyAi, setHistoryAi] = useState(false); // History: only what Claude ran
  const [showExport, setShowExport] = useState(false);
  const [showMove, setShowMove] = useState(false);
  const [details, setDetails] = useState<{ connId: string; db: string; table: string } | null>(null);
  const [importPreview, setImportPreview] = useState<ImportPreview | null>(null);
  const editors = useRef(new Map<string, EditorHandle>());
  const texts = useRef(new Map<string, string>()); // current SQL of each tab
  const savedTexts = useRef(new Map<string, string>()); // last saved/opened file content
  const [dirty, setDirty] = useState<Record<string, boolean>>({});
  const restored = useRef(false);

  const reloadConnections = useCallback(async () => {
    let list = await unwrap(api.connections.list());
    // Every connection lives in a folder. Ones without (older versions, imports) get the proposed folder once;
    // after that only the user moves them.
    const missing = list.filter((c) => !c.folder?.trim());
    if (missing.length) {
      const names = list.map((c) => c.name);
      for (const c of missing) await api.connections.save({ ...c, folder: autoFolder(c.name, names) }, {}).catch(() => {});
      list = await unwrap(api.connections.list());
    }
    setConnections(list);
  }, []);

  useEffect(() => {
    reloadConnections().catch((e) => setStatus(errorText(e)));
    reloadProfiles().catch(() => {});
    unwrap(api.settings.get()).then((s) => { setSmartSettings(s); setCopySettings(s); setSettings(s); }).catch(() => {});
    const offPrompt = api.on('ssh:prompt', (req: SshPromptRequest) => setSshPrompts((q) => [...q, req]));
    const reloadShares = () => unwrap(api.mcp.list())
      .then((list) => setShares(Object.fromEntries(list.map((i) => [i.connectionId, i]))))
      .catch(() => {});
    const offMcp = api.on('mcp:changed', reloadShares);
    const offHist = api.on('history:changed', () => setHistoryVersion((v) => v + 1));
    const offClosed = api.on('session:closed', ({ connectionId, reason }) => {
      setSessions((s) => { const n = { ...s }; delete n[connectionId]; return n; });
      metaCache.clear(connectionId);
      setAlert({ title: 'Connection lost', text: `${reason}\n\n${smart().autoConnect
        ? 'Run connects again. A query that was running is not started again by itself: it may have changed data already, so check before you run it again.'
        : 'Click “Connect” in the sidebar to reconnect.'}` });
    });
    return () => { offPrompt(); offClosed(); offMcp(); offHist(); };
  }, [reloadConnections]);

  const connById = (id: string | null) => connections.find((c) => c.id === id);

  // ---------- restore / persist open tabs ----------
  useEffect(() => {
    if (restored.current || !connections.length) return;
    restored.current = true;
    try {
      const saved = JSON.parse(getPrivate(TABS_KEY) ?? 'null') as PersistedTabs | null;
      if (!saved?.tabs?.length) return;
      const list = saved.tabs.filter((t) => connections.some((c) => c.id === t.connId));
      for (const t of list) {
        texts.current.set(t.id, t.sql);
        if (t.filePath && typeof t.savedSql === 'string') savedTexts.current.set(t.id, t.savedSql);
      }
      setTabs(list.map((t) => ({ id: t.id, connId: t.connId, title: t.title, initialSql: t.sql, filePath: t.filePath, named: t.named, savedId: t.savedId })));
      setDirty(Object.fromEntries(list.filter((t) => t.filePath && t.sql !== t.savedSql).map((t) => [t.id, true])));
      setActiveTabId(list.some((t) => t.id === saved.active) ? saved.active : list[0]?.id ?? null);
    } catch { /* corrupt: start fresh */ }
  }, [connections]);

  const persistTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const persistTabs = useCallback(() => {
    clearTimeout(persistTimer.current);
    persistTimer.current = setTimeout(() => {
      const data: PersistedTabs = {
        active: activeIdRef.current,
        tabs: tabsRef.current.map((t) => ({
          id: t.id, connId: t.connId, title: t.title, filePath: t.filePath, named: t.named, savedId: t.savedId,
          sql: texts.current.get(t.id) ?? t.initialSql,
          savedSql: savedTexts.current.get(t.id),
        })),
      };
      setPrivate(TABS_KEY, JSON.stringify(data));
    }, 500);
  }, []);
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  const activeIdRef = useRef(activeTabId);
  activeIdRef.current = activeTabId;
  useEffect(() => { if (restored.current) persistTabs(); }, [tabs, activeTabId, persistTabs]);

  function onTextChange(tabId: string, text: string) {
    texts.current.set(tabId, text);
    const tab = tabsRef.current.find((t) => t.id === tabId);
    if (tab?.filePath) {
      const isDirty = text !== savedTexts.current.get(tabId);
      setDirty((d) => (!!d[tabId] === isDirty ? d : { ...d, [tabId]: isDirty }));
    }
    persistTabs();
  }

  // ---------- .sql files ----------
  async function openFile() {
    const connId = currentConnId ?? connections[0]?.id ?? null;
    if (!connId) { setStatus('Add a connection first: a SQL tab always belongs to a connection.'); return; }
    try {
      const f = await unwrap(api.openFile());
      if (!f) return;
      const id = newTabId();
      texts.current.set(id, f.content);
      savedTexts.current.set(id, f.content);
      setTabs((t) => [...t, { id, connId, title: baseName(f.path), initialSql: f.content, filePath: f.path }]);
      setActiveTabId(id);
      setStatus('Opened ' + f.path);
    } catch (e) {
      setAlert({ title: 'Could not open the file', text: errorText(e) });
    }
  }

  async function saveFile(saveAs: boolean) {
    const tab = tabsRef.current.find((t) => t.id === activeIdRef.current);
    if (!tab) return;
    const text = editors.current.get(tab.id)?.getText() ?? texts.current.get(tab.id) ?? '';
    try {
      const p = await unwrap(api.saveFile(saveAs ? null : tab.filePath ?? null, text, tab.title));
      if (!p) return;
      texts.current.set(tab.id, text);
      savedTexts.current.set(tab.id, text);
      setTabs((list) => list.map((t) => (t.id === tab.id ? { ...t, filePath: p, title: baseName(p) } : t)));
      setDirty((d) => ({ ...d, [tab.id]: false }));
      setStatus('Saved ' + p);
    } catch (e) {
      setAlert({ title: 'Could not save the file', text: errorText(e) });
    }
  }
  const activeTab = tabs.find((t) => t.id === activeTabId);
  const currentConnId = activeTab?.connId ?? activeConnId;

  // ---------- tabs ----------
  const openTab = useCallback((connId: string | null, sql = '', autoRun = false, title?: string, savedId?: string) => {
    if (!connId) { setStatus('Select a connection in the sidebar first.'); return; }
    const conn = connections.find((c) => c.id === connId);
    const n = tabs.filter((t) => t.connId === connId).length + 1;
    // A tab opened with a name (saved query, double-clicked table) keeps it; others are named after their table.
    const tab: TabState = { id: newTabId(), connId, title: title ?? `${conn?.name ?? 'SQL'} ${n}`, initialSql: sql, autoRun, named: title ? 'user' : undefined, savedId };
    setTabs((t) => [...t, tab]);
    setActiveTabId(tab.id);
    setActiveConnId(connId);
  }, [connections, tabs]);

  function finishRename(save: boolean) {
    if (!renaming) return;
    const text = renaming.text.trim();
    if (save && text) setTabs((list) => list.map((t) => (t.id === renaming.id ? { ...t, title: text, named: 'user' } : t)));
    setRenaming(null);
    setTimeout(persistTabs, 0);
  }

  /** After a query ran: name the tab after its main table ("loan_accounts"), unless the user renamed it or it is a file. */
  function autoTitle(tabId: string, table: string) {
    setTabs((list) => list.map((t) => (t.id === tabId && t.named !== 'user' && !t.filePath && t.title !== table ? { ...t, title: table, named: 'auto' } : t)));
    setTimeout(persistTabs, 0);
  }

  // Closed tabs (encrypted on this PC, like the open ones), the last one at the end.
  const [closedTabs, setClosedTabs] = useState<ClosedTab[]>(() => readClosed(getPrivate(CLOSED_KEY)));
  const storeClosed = (list: ClosedTab[]) => { setClosedTabs(list); setPrivate(CLOSED_KEY, list.length ? JSON.stringify(list) : null); };
  function rememberClosed(list: TabState[]) {
    if (settings.keepClosedTabs === false) return;
    storeClosed(addClosed(closedTabs, list.map((t) => ({
      connId: t.connId, title: t.title, sql: editors.current.get(t.id)?.getText() ?? texts.current.get(t.id) ?? t.initialSql,
      filePath: t.filePath, savedSql: t.filePath ? savedTexts.current.get(t.id) : undefined, named: t.named, savedId: t.savedId,
      index: tabs.findIndex((x) => x.id === t.id),
    }))));
  }
  /** Ctrl+Shift+T: the tab closed last, at its old place. */
  function reopenTab() {
    const list = forConnections(closedTabs, connections.map((c) => c.id));
    const t = list[list.length - 1];
    if (!t) { setStatus(settings.keepClosedTabs === false ? 'Closed tabs are not kept (Settings → Keep closed tabs for a while)' : 'No closed tab to bring back'); return; }
    const id = newTabId();
    texts.current.set(id, t.sql);
    if (t.filePath && t.savedSql !== undefined) savedTexts.current.set(id, t.savedSql);
    setTabs((cur) => { const at = Math.max(0, Math.min(t.index, cur.length)); return [...cur.slice(0, at), { id, connId: t.connId, title: t.title, initialSql: t.sql, filePath: t.filePath, named: t.named, savedId: t.savedId }, ...cur.slice(at)]; });
    if (t.filePath && t.sql !== t.savedSql) setDirty((d) => ({ ...d, [id]: true }));
    setActiveTabId(id);
    setActiveConnId(t.connId);
    storeClosed(list.slice(0, -1));
    setStatus(`Reopened “${t.title}”${list.length > 1 ? ` (${list.length - 1} more: Ctrl+Shift+T)` : ''}`);
  }

  /** What "Move to a new laptop" takes from the window. */
  function collectMove(): MoveData {
    const { zoomLevel: _z, ...rest } = settings;
    return {
      saved: listSaved().map(({ id: _i, ...q }) => q),
      tabs: tabsRef.current.map((t) => ({ connId: t.connId, title: t.title, named: t.named, sql: editors.current.get(t.id)?.getText() ?? texts.current.get(t.id) ?? t.initialSql })).filter((t) => t.sql.trim()),
      settings: rest,
      theme,
    };
  }
  async function applyMoved(data: MoveData, idMap: Record<string, string>, useSettings: boolean): Promise<string> {
    restored.current = true; // the first connections arrive now: nothing to restore over the tabs added below
    await reloadProfiles().catch(() => {});
    await reloadConnections();
    const saved = importSaved(data.saved, 'both');
    const open = tabsRef.current.map((t) => ({ connId: t.connId, sql: editors.current.get(t.id)?.getText() ?? texts.current.get(t.id) ?? t.initialSql }));
    const added = tabsToOpen(data.tabs, idMap, open).map((t): TabState => ({ id: newTabId(), connId: t.connId, title: t.title, initialSql: t.sql, named: t.named }));
    for (const t of added) texts.current.set(t.id, t.initialSql);
    if (added.length) {
      setTabs((cur) => [...cur, ...added]);
      if (!activeIdRef.current) setActiveTabId(added[0].id);
    }
    if (useSettings) {
      applySettings(await unwrap(api.settings.save({ ...settings, ...data.settings, zoomLevel: undefined })));
      if (data.theme) changeTheme(data.theme);
    }
    return `${saved.added + saved.copies} saved quer${saved.added + saved.copies === 1 ? 'y' : 'ies'}, ${added.length} tab(s)${useSettings ? ', settings' : ''}`;
  }
  function applySettings(s: Settings) {
    setSmartSettings(s); setCopySettings(s); invalidateUsage(); setSettings(s);
    if (s.keepClosedTabs === false) storeClosed([]);
  }

  function closeTab(id: string) {
    const tab = tabs.find((t) => t.id === id);
    if (!tab) return;
    if (dirty[id] && !window.confirm(`"${tab.title}" has unsaved changes. Close it anyway?`)) return;
    rememberClosed([tab]);
    texts.current.delete(id);
    savedTexts.current.delete(id);
    api.query.closeTab(tab.connId, tab.id);
    const idx = tabs.findIndex((t) => t.id === id);
    const rest = tabs.filter((t) => t.id !== id);
    setTabs(rest);
    const next = settings.tabGroups !== false ? tabAfterClose(tabs, id) : rest[Math.min(idx, rest.length - 1)];
    if (activeTabId === id) setActiveTabId(next?.id ?? null);
  }

  function showTab(t: TabState | undefined) {
    if (!t) return;
    setActiveTabId(t.id);
    setActiveConnId(t.connId);
  }

  /** Every tab of one connection (right-click on its group). */
  function closeGroup(connId: string) {
    const own = tabs.filter((t) => t.connId === connId);
    const unsaved = own.filter((t) => dirty[t.id]).length;
    setConfirm({
      title: `Close ${own.length === 1 ? 'the tab' : `${own.length} tabs`} of “${connById(connId)?.name ?? ''}”?`,
      text: (settings.keepClosedTabs === false ? 'Their SQL is not kept, unless you saved it (☆ Save, or a .sql file). Queries you ran stay in History.' : 'Ctrl+Shift+T brings them back, one by one (the last 20 closed tabs).') +
        (unsaved ? `\n\n⚠ ${unsaved} .sql file${unsaved === 1 ? ' has' : 's have'} unsaved changes.` : ''),
      danger: true,
      okText: 'Close',
      onOk: () => {
        setConfirm(null);
        rememberClosed(own);
        for (const t of own) { texts.current.delete(t.id); savedTexts.current.delete(t.id); api.query.closeTab(t.connId, t.id); }
        const ids = new Set(own.map((t) => t.id));
        const rest = tabsRef.current.filter((t) => !ids.has(t.id));
        setTabs(rest);
        if (activeIdRef.current && ids.has(activeIdRef.current)) { if (rest.length) showTab(rest[rest.length - 1]); else setActiveTabId(null); }
      },
    });
  }

  /** Ctrl+Tab: next tab of this connection. Ctrl+Alt+→ / ←: next connection. */
  function stepTab(what: 'tab' | 'connection', dir: 1 | -1) {
    const next = what === 'tab' ? nextTab(tabs, activeTabId, dir) : nextConnectionTab(tabs, activeTabId, dir, lastTabOf.current);
    if (next && next.id !== activeTabId) showTab(next);
    else if (next) setStatus(what === 'tab' ? 'This connection has only one tab. Ctrl+Alt+→ goes to the next connection.' : 'Only one connection has open tabs.');
  }

  // Global shortcuts (capture phase so they work while Monaco has focus).
  const shortcuts = useRef<{ newTab(): void; closeTab(): void; reopen(): void; open(): void; save(as: boolean): void; step(what: 'tab' | 'connection', dir: 1 | -1): void }>({ newTab: () => {}, closeTab: () => {}, reopen: () => {}, open: () => {}, save: () => {}, step: () => {} });
  shortcuts.current = {
    newTab: () => openTab(currentConnId ?? null),
    closeTab: () => activeTabId && closeTab(activeTabId),
    reopen: reopenTab,
    open: () => openFile(),
    save: (as: boolean) => saveFile(as),
    step: stepTab,
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // F1 anywhere; Ctrl+/ outside the editor (inside it, Ctrl+/ comments the line).
      const inEditor = !!(e.target as HTMLElement)?.closest?.('.monaco-editor');
      if ((e.key === 'F1' && !e.ctrlKey && !e.altKey && !e.shiftKey) || (mod(e) && e.key === '/' && !inEditor)) {
        e.preventDefault(); e.stopPropagation(); setShowShortcuts((v) => !v); return;
      }
      // Behind an open dialog the tab shortcuts do nothing (Ctrl+S there belongs to the dialog).
      const dialogOpen = !!document.querySelector('.modal-backdrop');
      if (mod(e) && !dialogOpen) {
        const dir = e.key === 'Tab' && !e.altKey ? (e.shiftKey ? -1 : 1) : e.altKey && !e.shiftKey ? (e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0) : 0;
        if (dir) { e.preventDefault(); e.stopPropagation(); shortcuts.current.step(e.key === 'Tab' ? 'tab' : 'connection', dir); return; }
      }
      if (!mod(e) || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === 'p' && e.shiftKey) { e.preventDefault(); e.stopPropagation(); setShowPalette((v) => !v); return; }
      if (k === 'p' && !e.shiftKey) { e.preventDefault(); e.stopPropagation(); setShowSaved((v) => !v); }
      if (dialogOpen) return;
      if (k === 'b' && !e.shiftKey) { e.preventDefault(); e.stopPropagation(); setSidebarOpen((v) => !v); }
      if (k === 'e' && !e.shiftKey) { e.preventDefault(); e.stopPropagation(); shortcuts.current.newTab(); }
      if (k === 'w' && !e.shiftKey) { e.preventDefault(); e.stopPropagation(); shortcuts.current.closeTab(); }
      if (k === 't' && e.shiftKey) { e.preventDefault(); e.stopPropagation(); shortcuts.current.reopen(); }
      if (k === 'o' && !e.shiftKey) { e.preventDefault(); e.stopPropagation(); shortcuts.current.open(); }
      if (k === 's') { e.preventDefault(); e.stopPropagation(); shortcuts.current.save(e.shiftKey); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  // ---------- connect / disconnect ----------
  const connectingNow = useRef(new Map<string, Promise<SessionInfo | null>>());
  /** quiet: connect in the background (for ⇄ Compare): no new tab, the current tab stays in front.
   *  then: runs once connected (also when a password had to be asked first). */
  /** Resolves when the connection is open, or with null: it failed (already shown) or the password was not given. */
  async function connect(id: string, secrets?: Secrets, quiet = false, then?: () => void): Promise<SessionInfo | null> {
    const conn = connById(id);
    if (!conn) return null;
    const busy = connectingNow.current.get(id);
    if (busy) return busy;
    if (!secrets) {
      // Ask only for what is not saved: the DB password (connection setting) and/or the SSH secret
      // (the SSH profile's setting when the connection uses a profile).
      const profile = conn.ssh.enabled && conn.ssh.profileId ? profiles.find((p) => p.id === conn.ssh.profileId) : undefined;
      const sshAsk = conn.ssh.enabled && (profile ? profile.askPassword : conn.askPassword);
      const needs: PromptNeeds = {
        db: conn.askPassword,
        ssh: sshAsk ? { auth: profile?.auth ?? conn.ssh.auth, user: profile?.user ?? conn.ssh.user, host: profile?.host ?? conn.ssh.host, profileName: profile?.name } : null,
      };
      if (needs.db || needs.ssh) return new Promise((done) => setPwPrompt({ conn, needs, quiet, then, done }));
    }
    const opening = openSession(conn, secrets, quiet, then);
    connectingNow.current.set(id, opening);
    try { return await opening; } finally { connectingNow.current.delete(id); }
  }

  async function openSession(conn: ConnectionConfig, secrets: Secrets | undefined, quiet: boolean, then?: () => void): Promise<SessionInfo | null> {
    const id = conn.id;
    setConnecting((c) => ({ ...c, [id]: true }));
    setStatus(`Connecting to ${conn.name}…`);
    try {
      const info = await unwrap(api.session.connect(id, secrets));
      setSessions((s) => ({ ...s, [id]: info }));
      if (!quiet) setActiveConnId(id);
      setStatus(`Connected to ${conn.name}${info.readOnly ? ' (read-only)' : ''}`);
      await reloadConnections(); // host key fingerprint may have been stored
      if (!quiet && !tabs.some((t) => t.connId === id)) openTab(id);
      then?.();
      return info;
    } catch (e) {
      const kind = e instanceof ApiError ? e.error.kind : 'unknown';
      const detail = e instanceof ApiError && e.error.detail && e.error.detail !== e.error.message ? `\n\nDetails: ${e.error.detail}` : '';
      setAlert({ title: ERROR_TITLES[kind] ?? 'Connection failed', text: errorText(e) + detail });
      setStatus('Connection failed');
      return null;
    } finally {
      setConnecting((c) => ({ ...c, [id]: false }));
    }
  }

  async function disconnect(id: string) {
    await api.session.disconnect(id);
    setShares((s) => { const n = { ...s }; delete n[id]; return n; });
    metaCache.clear(id);
    setSessions((s) => { const n = { ...s }; delete n[id]; return n; });
    setStatus('Disconnected');
  }

  // ---------- sharing with Claude ----------
  async function startShare(id: string) {
    const info = await unwrap(api.mcp.start(id));
    setShares((s) => ({ ...s, [id]: info }));
    setStatus(`Sharing ${connById(id)?.name} with Claude (read-only)`);
  }
  async function stopShare(id: string) {
    await unwrap(api.mcp.stop(id));
    setShares((s) => { const n = { ...s }; delete n[id]; return n; });
    setStatus(`Stopped sharing ${connById(id)?.name ?? ''} with Claude`);
  }
  /** ✦ on a connection: on / off in one click. On connects first, in the background. Off keeps the connection open. The first time (Claude not connected yet) opens the full dialog. */
  async function toggleShare(id: string) {
    const conn = connById(id);
    if (!conn) return;
    try {
      if (shares[id]) { await stopShare(id); return; }
      const setup = await unwrap(api.mcp.setup(id)).catch(() => null);
      const share = () => { startShare(id).catch((e) => setAlert({ title: `Could not share “${conn.name}”`, text: errorText(e) })); };
      const connected = (next: () => void) => { if (sessions[id]) next(); else connect(id, undefined, true, next); };
      if (!setup?.desktop.ready && !setup?.code.ready) { connected(() => setShareFor(id)); return; } // that dialog asks for the PROD OK itself
      if (!defaultReadOnlyForName(conn.name) && conn.color !== 'red') { connected(share); return; }
      setConfirm({
        title: `Share “${conn.name}” with Claude?`,
        text: '⚠ This looks like a production / DR connection.\n\nThe rows Claude asks for (customer names, loan details, amounts…) are sent to Claude (Anthropic) and leave this PC. ' +
          'Claude can only read. Check your company’s data policy before sharing real customer data.',
        danger: true,
        okText: 'Share',
        onOk: () => { setConfirm(null); connected(share); },
      });
    } catch (e) { setStatus(errorText(e)); }
  }

  function toggleReadOnly(connId: string) {
    const conn = connById(connId);
    if (!conn) return;
    const next = !(sessions[connId]?.readOnly ?? conn.readOnly);
    const apply = async () => {
      setConfirm(null);
      await unwrap(api.session.setReadOnly(connId, next)).catch((e) => setStatus(errorText(e)));
      setSessions((s) => (s[connId] ? { ...s, [connId]: { ...s[connId], readOnly: next } } : s));
      await reloadConnections();
      setStatus(next ? `${conn.name}: read-only ON` : `${conn.name}: writes ALLOWED`);
    };
    if (!next) {
      setConfirm({
        title: 'Allow writes?',
        text: `Turn OFF read-only for “${conn.name}”?\n\nINSERT / UPDATE / DELETE / DDL will run for real.` +
          (defaultReadOnlyForName(conn.name) ? '\n\n⚠ This looks like a PROD / DR connection.' : ''),
        danger: true,
        okText: 'Allow writes',
        onOk: apply,
      });
    } else {
      apply();
    }
  }

  function deleteConnection(c: ConnectionConfig) {
    setConfirm({
      title: 'Delete connection',
      text: `Delete “${c.name}” and its query history?`,
      danger: true,
      okText: 'Delete',
      onOk: async () => {
        setConfirm(null);
        await api.connections.delete(c.id);
        setTabs((t) => t.filter((x) => x.connId !== c.id));
        storeClosed(closedTabs.filter((x) => x.connId !== c.id));
        setSessions((s) => { const n = { ...s }; delete n[c.id]; return n; });
        await reloadConnections();
      },
    });
  }

  // Clicking a connection in the sidebar goes to its tab (the one used last), so Ctrl+E / + Query tab then open a
  // tab for that connection. A connected connection without a tab gets one.
  const lastTabOf = useRef<Record<string, string>>({});
  if (activeTab) lastTabOf.current[activeTab.connId] = activeTab.id;
  function selectConnection(id: string) {
    setActiveConnId(id);
    if (activeTab?.connId === id) return;
    const own = tabs.filter((t) => t.connId === id);
    const tab = own.find((t) => t.id === lastTabOf.current[id]) ?? own[own.length - 1];
    if (tab) setActiveTabId(tab.id);
    else if (sessions[id]) openTab(id);
  }

  function openTable(connId: string, db: string, table: string) {
    const conn = connById(connId);
    if (!conn) return;
    const sql = conn.type === 'mysql'
      ? `SELECT * FROM \`${db}\`.\`${table}\``
      : `SELECT TOP 200 * FROM [${db}].${table.split('.').map((p) => `[${p}]`).join('.')}`;
    openTab(connId, sql, true, table);
  }

  // ---------- commands: the ☰ menu and the command palette (Ctrl+Shift+P) ----------
  const tabCmd = (action: string) => window.dispatchEvent(new CustomEvent('rowlight:tab-cmd', { detail: { tabId: activeTabId, action } }));
  const setRows = async (n: number) => {
    try { const saved = await unwrap(api.settings.save({ ...settings, selectLimit: n })); setSettings(saved); setStatus(n ? `Rows per SELECT: ${n.toLocaleString()}` : 'Rows per SELECT: all'); }
    catch (e) { setStatus(errorText(e)); }
  };
  const noTab = !activeTabId;
  const commands: Command[] = [
    { id: 'run', group: 'Query', label: 'Run the statement under the cursor', keys: 'Ctrl+Enter', icon: 'play', disabled: noTab, run: () => tabCmd('run') },
    { id: 'script', group: 'Query', label: 'Run the whole script', keys: 'Ctrl+Shift+Enter', icon: 'runAll', disabled: noTab, run: () => tabCmd('script') },
    { id: 'cancel', group: 'Query', label: 'Cancel the running query', icon: 'stop', disabled: noTab, run: () => tabCmd('cancel') },
    { id: 'format', group: 'Query', label: 'Format SQL (or JSON)', keys: 'Ctrl+Shift+F', icon: 'wand', disabled: noTab, run: () => tabCmd('format') },
    { id: 'savequery', group: 'Query', label: 'Save this query (★ Saved)', icon: 'starEmpty', disabled: noTab, run: () => tabCmd('saveQuery') },
    { id: 'compare', group: 'Query', label: 'Compare with another connection…', icon: 'compare', disabled: noTab, run: () => tabCmd('compare') },
    { id: 'results', group: 'View', label: 'Hide / show the results panel', keys: 'Ctrl+R', icon: 'layout', disabled: noTab, run: () => tabCmd('toggleResults') },
    { id: 'share', group: 'Query', label: 'Share this connection with Claude…', icon: 'sparkle', disabled: noTab, run: () => tabCmd('share') },
    { id: 'claude', group: 'Query', label: 'Claude activity: shared connections and query counts', icon: 'sparkle', run: () => setShowClaude(true) },
    { id: 'saved', group: 'Query', label: 'Saved queries', keys: 'Ctrl+P', icon: 'starFull', run: () => setShowSaved(true) },
    { id: 'history', group: 'Query', label: 'History', icon: 'history', run: () => setShowHistory((v) => !v) },
    { id: 'newtab', group: 'Tabs', label: 'New query tab', keys: 'Ctrl+E', icon: 'add', run: () => openTab(currentConnId ?? null) },
    { id: 'closetab', group: 'Tabs', label: 'Close tab', keys: 'Ctrl+W', icon: 'close', disabled: noTab, run: () => activeTabId && closeTab(activeTabId) },
    { id: 'reopentab', group: 'Tabs', label: 'Reopen closed tab', keys: 'Ctrl+Shift+T', disabled: !closedTabs.length, run: () => reopenTab() },
    { id: 'nexttab', group: 'Tabs', label: 'Next tab of this connection', keys: 'Ctrl+Tab', disabled: noTab, run: () => stepTab('tab', 1) },
    { id: 'prevtab', group: 'Tabs', label: 'Previous tab of this connection', keys: 'Ctrl+Shift+Tab', disabled: noTab, run: () => stepTab('tab', -1) },
    { id: 'nextconn', group: 'Tabs', label: 'Next connection', keys: 'Ctrl+Alt+→', disabled: noTab, run: () => stepTab('connection', 1) },
    { id: 'prevconn', group: 'Tabs', label: 'Previous connection', keys: 'Ctrl+Alt+←', disabled: noTab, run: () => stepTab('connection', -1) },
    { id: 'rename', group: 'Tabs', label: 'Rename tab', icon: 'edit', disabled: noTab, run: () => { const t = tabs.find((x) => x.id === activeTabId); if (t) setRenaming({ id: t.id, text: t.title }); } },
    { id: 'open', group: 'File', label: 'Open .sql file…', keys: 'Ctrl+O', icon: 'goToFile', run: () => openFile() },
    { id: 'save', group: 'File', label: 'Save to .sql file', keys: 'Ctrl+S', icon: 'save', disabled: noTab, run: () => saveFile(false) },
    { id: 'saveas', group: 'File', label: 'Save as…', keys: 'Ctrl+Shift+S', icon: 'save', disabled: noTab, run: () => saveFile(true) },
    { id: 'newconn', group: 'Connections', label: 'New connection', icon: 'plug', run: () => { setNewFolder(undefined); setEditing('new'); } },
    { id: 'import', group: 'Connections', label: 'Import connections…', icon: 'cloudDownload', run: () => importConnections() },
    { id: 'export', group: 'Connections', label: 'Export connections…', icon: 'export', run: () => setShowExport(true) },
    { id: 'move', group: 'Connections', label: 'Move to a new laptop: export / import everything…', icon: 'export', run: () => setShowMove(true) },
    { id: 'ssh', group: 'Connections', label: 'SSH profiles', icon: 'server', run: () => setProfilesDialog({}) },
    { id: 'sidebar', group: 'View', label: 'Hide / show the connections panel', keys: 'Ctrl+B', icon: 'layout', run: () => setSidebarOpen((v) => !v) },
    ...([100, 200, 500, 1000, 5000, 0] as const).map((n): Command => ({ id: 'rows' + n, group: 'Rows', label: `Rows per SELECT: ${n ? n.toLocaleString() : 'All'}`, run: () => setRows(n) })),
    { id: 'zoomin', group: 'View', label: 'Zoom in', keys: 'Ctrl+=', icon: 'zoomIn', run: () => api.zoom('in') },
    { id: 'zoomout', group: 'View', label: 'Zoom out', keys: 'Ctrl+-', icon: 'zoomOut', run: () => api.zoom('out') },
    { id: 'zoomreset', group: 'View', label: 'Reset zoom', keys: 'Ctrl+0', run: () => api.zoom('reset') },
    { id: 'theme-system', group: 'View', label: 'Theme: System', icon: 'colorMode', run: () => changeTheme('system') },
    { id: 'theme-light', group: 'View', label: 'Theme: Light', icon: 'colorMode', run: () => changeTheme('light') },
    { id: 'theme-dark', group: 'View', label: 'Theme: Dark', icon: 'colorMode', run: () => changeTheme('dark') },
    { id: 'settings', group: 'App', label: 'Settings', icon: 'gear', run: () => setShowSettings(true) },
    { id: 'shortcuts', group: 'App', label: 'Keyboard shortcuts', keys: 'F1', icon: 'keyboard', run: () => setShowShortcuts(true) },
    { id: 'update', group: 'App', label: 'Check for updates', icon: 'cloudDownload', run: () => { api.update.check(); setStatus('Checking for updates…'); } },
  ];
  const menuItems: MenuItem[] = [
    { label: 'Open .sql file…', hint: 'Ctrl+O', icon: 'goToFile', onClick: () => openFile() },
    { label: 'Save to .sql file', hint: 'Ctrl+S', icon: 'save', disabled: noTab, onClick: () => saveFile(false) },
    { label: 'Save as…', hint: 'Ctrl+Shift+S', disabled: noTab, onClick: () => saveFile(true) },
    { label: 'Reopen closed tab', hint: 'Ctrl+Shift+T', disabled: !closedTabs.length, sep: true, onClick: () => reopenTab() },
    { label: 'Move to a new laptop…', icon: 'export', onClick: () => setShowMove(true) },
    { label: 'SSH profiles', icon: 'server', sep: true, onClick: () => setProfilesDialog({}) },
    { label: 'Claude activity', icon: 'sparkle', onClick: () => setShowClaude(true) },
    { label: 'Settings', icon: 'gear', onClick: () => setShowSettings(true) },
    { label: 'Keyboard shortcuts', hint: 'F1', icon: 'keyboard', onClick: () => setShowShortcuts(true) },
    { label: 'Command palette', hint: 'Ctrl+Shift+P', icon: 'search', onClick: () => setShowPalette(true) },
    { label: `Zoom in (now ${zoomPct}%)`, hint: 'Ctrl+=', icon: 'zoomIn', sep: true, onClick: () => api.zoom('in') },
    { label: 'Zoom out', hint: 'Ctrl+-', icon: 'zoomOut', onClick: () => api.zoom('out') },
    { label: 'Reset zoom', hint: 'Ctrl+0', onClick: () => api.zoom('reset') },
    { label: `Theme: ${THEME_LABEL[theme].replace(/^\S+\s/, '')} → ${THEME_LABEL[THEME_NEXT[theme]].replace(/^\S+\s/, '')}`, icon: 'colorMode', onClick: () => changeTheme(THEME_NEXT[theme]) },
    { label: 'Check for updates', icon: 'cloudDownload', sep: true, onClick: () => { api.update.check(); setStatus('Checking for updates…'); } },
  ];

  async function importConnections() {
    try {
      const p = await unwrap(api.connections.importPreview());
      if (p) setImportPreview(p);
    } catch (e) {
      setAlert({ title: 'Import failed', text: errorText(e) });
    }
  }

  const insertIntoEditor = (text: string) => {
    if (activeTabId) editors.current.get(activeTabId)?.insert(text);
  };

  return (
    <div className="app">
      <div className="topbar">
        <button className={'sidebar-toggle' + (sidebarOpen ? ' active' : '')} onClick={() => setSidebarOpen((v) => !v)}
          title={(sidebarOpen ? 'Hide' : 'Show') + ' the connections panel (Ctrl+B)'}>☰</button>
        <span className="brand">Rowlight</span>
        <button onClick={() => openTab(currentConnId ?? null)} title={`New query tab for ${connById(currentConnId ?? null)?.name ?? "the selected connection"} (Ctrl+E). For another connection: click it on the left, or its SQL button`}><Icon name="add" /><span>Query tab</span></button>
        <button onClick={() => setShowSaved(true)} title="Saved queries: find one by typing a few words (Ctrl+P)"><Icon name="starFull" /><span>Saved</span></button>
        <button className={showHistory ? 'active' : ''} onClick={() => setShowHistory((v) => !v)} title="Queries you ran on this connection"><Icon name="history" /><span>History</span></button>
        <MenuButton title="More: open / save files, SSH profiles, settings, shortcuts, zoom, theme" items={menuItems}><Icon name="menu" /><span>Menu</span></MenuButton>
        <span className="spacer" />
        <button className="palette-btn" onClick={() => setShowPalette(true)} title="Command palette: type any action (Ctrl+Shift+P)"><Icon name="search" /><span>Type an action…</span><kbd>Ctrl+Shift+P</kbd></button>
        <button className="icon-btn" title={`Theme: ${theme} (click: System → Light → Dark)`} onClick={() => changeTheme(THEME_NEXT[theme])}><Icon name="colorMode" /></button>
      </div>
      <UpdateBar />
      <div className="main">
        <div className="sidebar-wrap" style={{ display: sidebarOpen ? 'contents' : 'none' }}>
        <Sidebar
          connections={connections}
          sessions={sessions}
          connecting={connecting}
          shared={shares}
          activeConnId={currentConnId ?? null}
          onSelect={selectConnection}
          onToggleShare={toggleShare}
          onCopyName={(name) => { copyText(name).then(() => setStatus(`Copied: ${name}`)).catch((e) => setStatus('Not copied: ' + errorText(e))); }}
          onConnect={(id) => connect(id)}
          onDisconnect={disconnect}
          onNew={(folder) => { setNewFolder(folder); setEditing('new'); }}
          onExport={() => setShowExport(true)}
          onImport={importConnections}
          onEdit={(c) => setEditing(c)}
          onDelete={deleteConnection}
          onNewTab={(id) => openTab(id)}
          onOpenTable={openTable}
          onTableDetails={(connId, db, table) => setDetails({ connId, db, table })}
          onInsert={insertIntoEditor}
          onSetFolder={async (c, folder) => { await api.connections.save({ ...c, folder }, {}).catch((e) => setStatus(errorText(e))); await reloadConnections(); setStatus(`Moved “${c.name}” to ${folder}`); }}
          onRenameFolder={async (from, to) => {
            const moved = connections.filter((c) => { const f = (c.folder ?? '').trim(); return f === from || f.startsWith(from + ' /'); });
            for (const c of moved) await api.connections.save({ ...c, folder: to + (c.folder ?? '').trim().slice(from.length) }, {}).catch(() => {});
            await reloadConnections();
            setStatus(`Folder renamed: ${from} → ${to} (${moved.length} connection${moved.length === 1 ? '' : 's'})`);
          }}
        />
        </div>
        <div className="workspace">
          <TabBar tabs={tabs} activeId={activeTabId} connections={connections} sessions={sessions} dirty={dirty}
            grouped={settings.tabGroups !== false} renaming={renaming} onRenaming={setRenaming} onFinishRename={finishRename}
            onSelect={showTab} onSelectConnection={selectConnection} onClose={closeTab} onCloseGroup={closeGroup} onNewTab={(id) => openTab(id)}
            onConnect={(id) => connect(id)} onDisconnect={disconnect} />
          <div className="tab-content">
            {tabs.length === 0 && (
              <div className="empty welcome">
                <h2>Rowlight</h2>
                {connections.length ? (
                  <p>Click <b>Connect</b> on a connection on the left (or double-click it). A query tab opens.</p>
                ) : (
                  <p>Start by adding a connection, or import the connections a colleague exported.</p>
                )}
                <div className="welcome-actions">
                  <button className="primary" onClick={() => { setNewFolder(undefined); setEditing('new'); }}><Icon name="plug" /><span>New connection</span></button>
                  <button onClick={importConnections}><Icon name="cloudDownload" /><span>Import connections…</span></button>
                  {!connections.length && <button onClick={() => setShowMove(true)}><Icon name="cloudDownload" /><span>Import from my old laptop…</span></button>}
                  <button onClick={() => setShowPalette(true)}><Icon name="search" /><span>All actions</span></button>
                  <button onClick={() => setShowShortcuts(true)}><Icon name="keyboard" /><span>Shortcuts &amp; how-to</span></button>
                </div>
                <p className="muted small">Ctrl+Enter run · Ctrl+E new tab · Ctrl+P saved queries · Ctrl+Shift+P all actions · F1 shortcuts</p>
              </div>
            )}
            {tabs.map((t) => {
              const conn = connById(t.connId);
              if (!conn) return null;
              return (
                <QueryTab
                  key={t.id}
                  tab={t}
                  active={t.id === activeTabId}
                  conn={conn}
                  session={sessions[t.connId]}
                  onNewTab={() => shortcuts.current.newTab()}
                  onOpenSql={(sql, run) => openTab(t.connId, sql, !!run)}
                  onToggleReadOnly={() => toggleReadOnly(t.connId)}
                  onRegister={(id, h) => (h ? editors.current.set(id, h) : editors.current.delete(id))}
                  onTextChange={onTextChange}
                  onStatus={setStatus}
                  onHistoryChanged={() => setHistoryVersion((v) => v + 1)}
                  onShare={() => setShareFor(t.connId)}
                  shared={!!shares[t.connId]}
                  connections={connections}
                  sessions={sessions}
                  onConnect={(id) => connect(id, undefined, true)}
                  connecting={!!connecting[t.connId]}
                  onAutoTitle={(table) => autoTitle(t.id, table)}
                  onLinkSaved={(savedId, name) => { setTabs((list) => list.map((x) => (x.id === t.id ? { ...x, savedId, title: x.filePath ? x.title : name, named: x.filePath ? x.named : 'user' } : x))); setTimeout(persistTabs, 0); }}
                  rowLimit={settings.selectLimit}
                  onRowLimit={async (n) => {
                    try { const saved = await unwrap(api.settings.save({ ...settings, selectLimit: n })); setSettings(saved); }
                    catch (e) { setStatus(errorText(e)); }
                  }}
                />
              );
            })}
          </div>
        </div>
        {showHistory && (
          <HistoryPanel
            connId={currentConnId ?? null}
            connName={connById(currentConnId ?? null)?.name ?? ''}
            version={historyVersion}
            aiOnly={historyAi}
            onAiOnly={setHistoryAi}
            onInsert={insertIntoEditor}
            onClose={() => setShowHistory(false)}
          />
        )}
      </div>
      <div className="statusbar">
        <span className="status-msg">{status}</span>
        <span className="spacer" />
        {activeTab && (() => {
          const c = connById(activeTab.connId);
          const s = sessions[activeTab.connId];
          const ro = s?.readOnly ?? c?.readOnly;
          return <>
            <span className="status-item" title="Connection of the current tab">
              <span className={'dot ' + (s ? 'on' : 'off')} /> {c?.name ?? ''}
            </span>
            {s?.currentDatabase && <span className="status-item" title="Default database of the connection"><Icon name="database" /> {s.currentDatabase}</span>}
            <span className={'status-item ' + (ro ? 'ro' : 'rw')} title={ro ? 'Read-only: writes are blocked' : 'Writes allowed'}><Icon name={ro ? 'lock' : 'unlock'} /> {ro ? 'Read-only' : 'Writes allowed'}</span>
            <span className="status-item" title="Rows a SELECT returns at first (Rows ▾ in the toolbar)">Rows {settings.selectLimit ? settings.selectLimit.toLocaleString() : 'all'}</span>
          </>;
        })()}
        <ClaudeRunning shares={shares} nameOf={(id) => connById(id)?.name ?? '?'} />
        <button className={'status-item status-claude' + (Object.keys(shares).length ? ' on' : '')} onClick={() => setShowClaude(true)}
          title={(Object.keys(shares).length ? 'Shared with Claude: ' + Object.keys(shares).map((id) => `${connById(id)?.name ?? '?'} (${shares[id].queries} requests)`).join(', ') : 'Nothing is shared with Claude') + '\nClick: switch sharing on / off, and see how much Claude used each connection'}>
          <Icon name="sparkle" /> {Object.keys(shares).length ? `${Object.keys(shares).length} shared · ${Object.values(shares).reduce((n, s) => n + s.queries, 0)} requests` : 'Not shared'}
        </button>
        <span className="status-item">{Object.keys(sessions).length} connected</span>
      </div>

      {editing && (
        <ConnectionDialog
          initial={editing === 'new' ? undefined : editing}
          defaultFolder={editing === 'new' ? newFolder : undefined}
          profiles={profiles}
          connections={connections}
          onManageProfiles={(selectId) => setProfilesDialog({ selectId })}
          onProfilesChanged={reloadProfiles}
          onClose={() => setEditing(null)}
          onSaved={async (c) => {
            setEditing(null);
            // Pairing works both ways: DR gets "Compare with LP" too, unless it already has a partner.
            const partner = c.compareWith ? connections.find((x) => x.id === c.compareWith) : undefined;
            if (partner && !partner.compareWith) await api.connections.save({ ...partner, compareWith: c.id }, {}).catch(() => {});
            await reloadConnections();
            setActiveConnId(c.id);
            if (sessions[c.id]) setStatus('Saved. Disconnect and connect again to apply connection changes.');
          }}
        />
      )}
      {profilesDialog && (
        <SshProfilesDialog profiles={profiles} initialId={profilesDialog.selectId}
          onChanged={async () => { await reloadProfiles(); await reloadConnections(); }}
          onClose={() => setProfilesDialog(null)} />
      )}
      {/* before the password prompts and alerts: they must open on top of it */}
      {showClaude && (
        <ClaudeUsageDialog connections={connections} sessions={sessions} shares={shares} connecting={connecting} version={historyVersion}
          onToggle={toggleShare} onManage={setShareFor}
          onHistory={(id) => { setShowClaude(false); selectConnection(id); setHistoryAi(true); setShowHistory(true); }}
          onClose={() => setShowClaude(false)} />
      )}
      {pwPrompt && (
        <PasswordPrompt conn={pwPrompt.conn} needs={pwPrompt.needs} onCancel={() => { setPwPrompt(null); pwPrompt.done(null); }}
          onSubmit={(s) => { const id = pwPrompt.conn.id; const { quiet, then, done } = pwPrompt; setPwPrompt(null); connect(id, s, !!quiet, then).then(done); }} />
      )}
      {sshPrompts[0] && (
        <SshPromptDialog key={sshPrompts[0].requestId} req={sshPrompts[0]} onAnswer={(a) => {
          api.ssh.answerPrompt(sshPrompts[0].requestId, a);
          setSshPrompts((q) => q.slice(1));
        }} />
      )}
      {shareFor && connById(shareFor) && (
        <ShareDialog
          conn={connById(shareFor)!}
          info={shares[shareFor]}
          limit={cleanClaudeLimit(settings.claudeLimit)}
          onClose={() => setShareFor(null)}
          onStart={() => startShare(shareFor)}
          onStop={() => stopShare(shareFor)}
        />
      )}
      {details && (
        <TableDetailsDialog connId={details.connId} database={details.db} table={details.table}
          onClose={() => setDetails(null)}
          onOpenSql={(sql, title) => openTab(details.connId, sql, false, title)} />
      )}
      {showExport && (
        <ExportDialog connections={connections} onCancel={() => setShowExport(false)}
          onDone={(msg) => { setShowExport(false); setStatus(msg); }} />
      )}
      {showMove && (
        <MoveDialog connectionCount={connections.length} collect={collectMove} onImported={applyMoved}
          onDone={(msg) => { setShowMove(false); setStatus(msg); }} onClose={() => setShowMove(false)} />
      )}
      {importPreview && (
        <ImportDialog preview={importPreview} onCancel={() => setImportPreview(null)}
          onDone={async (msg) => { setImportPreview(null); setStatus(msg); await reloadConnections(); }} />
      )}
      {showShortcuts && <ShortcutsDialog onClose={() => setShowShortcuts(false)} />}
      {showPalette && <CommandPalette commands={commands} onClose={() => setShowPalette(false)} />}
      {showSaved && (
        <SavedQueriesDialog
          connName={connById(currentConnId ?? null)?.name ?? null}
          connections={connections}
          onClose={() => setShowSaved(false)}
          onOpen={(q, run) => openTab(currentConnId ?? null, q.sql, run, q.name, q.id)}
          onInsert={(q) => insertIntoEditor(q.sql)}
        />
      )}
      {showSettings && (
        <SettingsDialog settings={settings} theme={theme} onTheme={changeTheme} onCancel={() => setShowSettings(false)}
          onSave={async (s) => { applySettings(await unwrap(api.settings.save(s))); setShowSettings(false); }} />
      )}
      {confirm && <ConfirmDialog {...confirm} onCancel={() => setConfirm(null)} />}
      {alert && <ConfirmDialog title={alert.title} text={alert.text} okText="OK" alertOnly onOk={() => setAlert(null)} onCancel={() => setAlert(null)} />}
    </div>
  );
}
