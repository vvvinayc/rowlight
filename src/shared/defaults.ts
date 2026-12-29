// Defaults shared by main and renderer.

/** New connections whose name contains "prod" or "dr" start in read-only mode. */
export function defaultReadOnlyForName(name: string): boolean {
  const n = name.toLowerCase();
  return n.includes('prod') || n.includes('dr');
}

export const DEFAULT_SELECT_LIMIT = 1000;

/** Smart editor features (Settings → Smart features), all on by default. */
export const SMART_KEYS = ['clauseAware', 'functions', 'snippets', 'history', 'didYouMean', 'safety', 'blankLineSplit', 'runAtCursor', 'autoConnect', 'fixStar', 'params', 'pasteList', 'saveChecks'] as const;
export const SMART_LABELS: Record<(typeof SMART_KEYS)[number], [title: string, detail: string]> = {
  clauseAware: ['Clause-aware suggestions', 'Different suggestions after SELECT, WHERE, GROUP BY, ORDER BY'],
  functions: ['SQL functions with hints', 'COUNT, DATE_FORMAT, COALESCE… with how to use them'],
  snippets: ['Snippets', 'sel, cnt, dup, grp, top, month, miss… expand into a full query'],
  history: ['Learn from my history', 'Rank tables / columns / joins by use; remember my own joins'],
  didYouMean: ['Did-you-mean fixes', 'One-click fix for a misspelled column or table in an error'],
  safety: ['Safety hints', 'UPDATE/DELETE without WHERE, JOIN without ON, SELECT * on big tables'],
  blankLineSplit: ['Blank line ends a statement', 'No ";" needed between queries separated by an empty line (MySQL). Format adds the ";"'],
  fixStar: ['"*" after columns means alias.*', 'select a.id, * from t a runs as a.id, a.* (MySQL needs the alias)'],
  pasteList: ['Pasted list → IN list', "Paste a column of values after IN ( or = and it becomes ('a', 'b', 'c')"],
  params: ['Ask for :name values', 'where loan_id = :loan asks for the value when you run it'],
  saveChecks: ['Check grid changes when saving', 'Enum columns get a list; a save that MySQL would cut or blank is undone and explained'],
  autoConnect: ['Connect when you press Run', 'A tab that is not connected shows Connect & Run. Off: connect on the left first'],
  runAtCursor: ['Ctrl+Enter runs the statement under the cursor', 'Ctrl+Shift+Enter runs the whole script. Off: Ctrl+Enter runs the whole script'],
};
export const DEFAULT_PORTS = { mysql: 3306, mssql: 1433 } as const;

/** Connection colours (shown on the sidebar, tabs and toolbar). Readable in both themes. */
export const CONNECTION_COLORS: Record<string, string> = {
  red: '#e5484d',
  orange: '#f08c2e',
  yellow: '#d4a017',
  green: '#30a46c',
  blue: '#3e7bfa',
  purple: '#8e4ec6',
  gray: '#8b8d98',
};

export function connectionColor(name?: string): string | undefined {
  return name ? CONNECTION_COLORS[name] : undefined;
}

/** Automatic colour from the name: UAT / staging yellow, PROD red, DR orange, dev / local green. */
export function defaultColorForName(name: string): string | undefined {
  const n = name.toLowerCase();
  if (/\b(uat|stag(e|ing)?|qa|test|sit)\b/.test(n)) return 'yellow';
  if (/prod/.test(n)) return 'red';
  if (/\bdr\b|disaster/.test(n)) return 'orange';
  if (/\b(dev|local|localhost)\b/.test(n)) return 'green';
  return undefined;
}

/** Colour shown for a connection: the one picked, "none" = no colour, not set = automatic from the name. */
export function colorOf(conn: { color?: string; name: string } | undefined): string | undefined {
  if (!conn || conn.color === 'none') return undefined;
  return connectionColor(conn.color ?? defaultColorForName(conn.name));
}
