// Keyboard shortcuts reference (F1 or Ctrl+/). Grouped and searchable.

import React, { useEffect, useRef, useState } from 'react';
import { isMac } from '../platform';

const GROUPS: { title: string; items: [keys: string, what: string, how?: string][] }[] = [
  {
    title: 'Tabs, files and window',
    items: [
      ['Ctrl+Shift+P', 'Command palette: type any action and press Enter', "Format, compare, export, rows 500, dark theme, SSH profiles… Also the “Type an action…” box at the top right."],
      ['Ctrl+E', 'New query tab for the connection of the current tab'],
      ['Double-click a tab', 'Rename it', "Tabs are named after the main table of their query (loan_accounts) until you rename them; your name is kept."],
      ['☰ Menu (top bar)', 'Open / save .sql files, SSH profiles, Settings, shortcuts, zoom, theme, updates'],
      ['⋮ (query toolbar)', 'More actions: run script, format, save query, compare, Share with Claude, hide results'],
      ['Click a connection on the left', 'Go to its tab (opens one if it has none)', "To work on two connections side by side (e.g. LP Production and DR): click DR on the left, or its SQL button, and you get a DR tab next to the LP one. Ctrl+E then opens more DR tabs. Give each connection a colour (✎ Edit → Colour) to tell the tabs apart."],
      ['Search box (connections panel)', 'Find connections by name or folder, and tables in connected ones', "Type “dr” to see every DR connection; folders open while searching."],
      ['New folder button (connections panel)', 'New folder (client, or Client / Product)', "Make the folder first, then drag connections onto it, or right-click it → New connection here."],
      ['Drag a connection onto a folder', 'Move it to that folder', "Or right-click the connection → Move to folder…"],
      ['Right-click a folder', 'New connection here, New sub-folder…, Rename folder…, Delete folder (when empty)', "Every connection is in a folder, proposed from its name (KGFS LP Production → KGFS / LP). Click a folder to open / close it. Inside a folder: Production, DR, UAT, Preprod, Dev."],
      ['Tab colours', 'Automatic: PROD red, DR orange, UAT / staging yellow, dev green', "Comes from the connection name. To choose another colour, or none: ✎ Edit the connection → Colour (A = automatic, ∅ = no colour)."],
      ['Ctrl+Tab / Ctrl+Shift+Tab', 'Next / previous tab of the same connection'],
      ['Ctrl+Alt+→ / Ctrl+Alt+←', 'Next / previous connection (the tab you used last there)'],
      ['Click a connection above the tabs', 'Show its tabs, at the one you used last', "Shown when two or more connections have tabs: connections on top, the tabs of the open connection below. Right-click a connection: new tab, close all its tabs, disconnect. The number at the right end lists all open tabs. Settings → Connections above the tabs switches it off."],
      ['Mouse wheel on the tab bar', 'Scroll the tabs'],
      ['Ctrl+W', 'Close the current tab'],
      ['Middle-click a tab', 'Close that tab'],
      ['Ctrl+Shift+T', 'Bring back the tab you closed last', "Press again for the one before it: the last 20 closed tabs are kept, also after a restart (Settings: Keep closed tabs for a while)."],
      ['Claude is running (status bar)', 'The query Claude runs now: connection, time and Stop', "Shown after 2 seconds. Click ✦ next to it for the SQL. Stop cancels the query in the database. Longest time: Settings → Time limit for Claude's queries (5 min at first). Your own queries have no limit."],
      ['☰ Menu → Move to a new laptop…', 'Everything in one file: connections, saved queries, open tabs, settings', "Export on the old computer, import on the new one. With a passphrase the saved passwords come along and the whole file is encrypted."],
      ['Ctrl+O', 'Open a .sql file'],
      ['Ctrl+S', 'Save the tab to a .sql file'],
      ['Ctrl+Shift+S', 'Save as…'],
      ['Ctrl+B', 'Hide / show the connections panel (also the ☰ button)', "Gives the editor and results the full width. Rowlight remembers it."],
      ['Ctrl+R', 'Hide / show the results panel', "Gives the editor the full height. Running a query shows the results again."],
      ['Esc', 'Close a dialog'],
    ],
  },
  {
    title: 'Running queries',
    items: [
      ['Ctrl+Enter', 'Run the selection, or the statement under the cursor (it flashes). Setting off: the whole script', "Put the cursor anywhere inside a query: only that query runs. Queries are separated by ; or by an empty line. Select text to run just that."],
      ['Connect & Run', 'Run on a tab that is not connected: connects first, then runs', "Ctrl+Enter does the same. Stop while it connects: nothing runs. On a PROD / DR connection with writes allowed, SQL that can change data asks first. If a connection drops during a query, the query is never started again by itself. Settings → Connect when you press Run switches it off."],
      ['Rows ▾ (toolbar)', 'How many rows a SELECT returns at first: 100 … 5000 or All (applies to every tab)', "After a limited result: ↓ more loads the next page, All rows loads the rest (asks after 100,000)."],
      ['Ctrl+Shift+Enter', 'Run the whole script (also the ▶▶ Script button)', "Every query in the tab runs, one after the other; each result gets its own tab."],
      ['Ctrl+P', 'Saved queries: find one by typing a few words (also the ★ Saved button)', "Save a query with ☆ Save in the tab (or right-click → Save this query). Ctrl+P, type a few words of the name, SQL, connection or folder; Enter opens it in a new tab, Ctrl+Enter opens and runs it. ✎ Edit changes the name and the SQL."],
      ['⇄ Compare with …', 'Run the query under the cursor on two connections and show the differences', "Pair two connections once: ✎ Edit → Compare with (e.g. LP Production ↔ DR). The tab then has a ⇄ Compare with DR button. Changed values, rows only on one side and identical rows are shown; SELECT only. For any other connection: ▾ next to the button, or right-click → Compare with another connection…."],
      ['Ctrl+V a column of values', "After IN ( or = it becomes ('a', 'b', 'c')", "Copy IDs from Excel, a result or a chat (one per line) and paste after where loan_id in ( or where loan_id = . Text gets quotes; numbers too when the column is text (e.g. loan_id VARCHAR), not for a number column; = becomes IN (…), the ) is added. Ctrl+Z gives the paste as it was. Anywhere else: select the lines, right-click → Make a list."],
      [':name in a query', 'Asks for the value when you run it', "Write where loan_id = :loan and run: a box asks for :loan. Numbers stay numbers, text gets quotes, 1,2,3 works for IN. The last value is remembered."],
      ['Ctrl+Shift+F', 'Format the selection, or the whole script (adds missing ";"). Pasted JSON is formatted as JSON', "Paste a JSON value into a tab and press Ctrl+Shift+F (or the Format button): one value per line, numbers kept exactly (655.00 stays 655.00). Right-click → JSON: one line puts it back on one line."],
      ['Ctrl+.', 'Quick fix on the underlined word, e.g. "Add ;"', "Click on the underlined word, press Ctrl+. and pick the fix from the menu."],
      ['F8 / Shift+F8', 'Go to the next / previous warning'],
    ],
  },
  {
    title: 'Suggestions',
    items: [
      ['Ctrl+Space', 'Show suggestions (tables, columns, joins, functions, snippets)', "After FROM: tables; after \"la.\": columns; after JOIN \u2026 ON: join conditions. Type sel, cnt or dup and press Tab for a ready query."],
      ['FROM + part of a database name, Tab', 'Database first, then its tables', "Type from enc: encoredb is suggested; Tab inserts encoredb. and lists its tables; type a few letters and Tab again (encoredb.npa_transactions nt). Works for any database, whichever is selected in the DB list. Part of a table name (from npa_tr) also finds tables in other databases."],
      ['FROM / JOIN + table', 'The table comes with the alias you usually use for it (e.g. loan_accounts la)', "Rowlight learns your aliases from the queries you run; the suggestion says \"alias la (yours)\". New tables get an alias from their name."],
      ['Tab / Enter', 'Accept the highlighted suggestion'],
      ['Esc', 'Close the suggestion list'],
      ['Pick a function, then type', 'Column names are suggested for every value: CONCAT(a, b)', "Tab takes the marked suggestion; with the list closed, Tab goes to the next value."],
      ['Ctrl+Shift+Space', 'Show the parameters of the function'],
    ],
  },
  {
    title: 'Box selection and multiple cursors',
    items: [
      ['Alt+drag', 'Box (column) selection, like SSMS: type once and every line gets it', "Hold Alt, press the mouse at the start of the first line and drag straight down. A thin cursor shows on every line; type \"la.\" and all lines get it. Drag sideways too to select a block and delete or replace it on every line."],
      ['Shift+Alt+drag', 'Box selection (also works)'],
      ['Ctrl+Shift+Alt+Up / Ctrl+Shift+Alt+Down', 'Box selection with the keyboard: add the line above / below', "Put the cursor at the start of the first line, hold Ctrl+Shift+Alt and press \u2193 once per line, then type."],
      ['Ctrl+Shift+Alt+Left / Ctrl+Shift+Alt+Right', 'Box selection with the keyboard: make the box wider / narrower'],
      ['Ctrl+Click', 'Add another cursor', "Hold Ctrl and click in several places; typing goes to all of them. Esc goes back to one cursor."],
      ['Ctrl+Alt+Up / Ctrl+Alt+Down', 'Add a cursor on the line above / below'],
      ['Shift+Alt+I', 'A cursor at the end of every selected line', "Select some lines, press Shift+Alt+I, then type \",\" to add a comma at the end of each."],
      ['Ctrl+D', 'Also select the next occurrence of the word', "Double-click a word, press Ctrl+D a few times, then type to rename all of them at once."],
      ['Ctrl+Shift+L', 'Select all occurrences of the word'],
      ['Ctrl+U', 'Undo the last cursor'],
      ['Esc', 'Back to one cursor'],
    ],
  },
  {
    title: 'Editing',
    items: [
      ['Ctrl+Z / Ctrl+Y', 'Undo / redo'],
      ['Ctrl+X / Ctrl+C', 'Cut / copy (the whole line when nothing is selected)'],
      ['Ctrl+L', 'Select the line'],
      ['Alt+Up / Alt+Down', 'Move the line up / down'],
      ['Shift+Alt+Up / Shift+Alt+Down', 'Duplicate the line up / down'],
      ['Ctrl+Shift+K', 'Delete the line'],
      ['Ctrl+Enter', 'Runs the query (not "insert line below")'],
      ['Ctrl+] / Ctrl+[', 'Indent / outdent'],
      ['Ctrl+/', 'Comment / uncomment the line'],
      ['Shift+Alt+A', 'Block comment /* … */'],
      ['Ctrl+Backspace / Ctrl+Delete', 'Delete the word before / after'],
      ['Ctrl+Shift+[ / Ctrl+Shift+]', 'Fold / unfold the block (long queries)'],
    ],
  },
  {
    title: 'Find and move',
    items: [
      ['Ctrl+F', 'Find in the editor'],
      ['Ctrl+H', 'Find and replace'],
      ['F3 / Shift+F3', 'Find next / previous'],
      ['Ctrl+G', 'Go to line'],
      ['Ctrl+Home / Ctrl+End', 'Start / end of the script'],
      ['Ctrl+Left / Ctrl+Right', 'Jump one word'],
      ['Ctrl+Shift+\\', 'Jump to the matching bracket'],
    ],
  },
  {
    title: 'Results grid',
    items: [
      ['Click / Shift+Click', 'Select a cell / extend the selection to here'],
      ['Arrow keys', 'Move between cells (scrolls sideways to hidden columns)'],
      ['Shift+Arrows', 'Extend the selection'],
      ['Click a row number', 'Select the whole row, then Ctrl+C', "Shift+Click another row number or drag down the numbers for several rows. Click # (top left) to select everything."],
      ['Home / Shift+End', 'Select the whole row with the keyboard: Home, then Shift+End, then Ctrl+C', "Click a cell in the row, press Home, then Shift+End. Shift+\u2193 adds the next rows. Ctrl+Shift+C copies with column names."],
      ['PageUp / PageDown', 'Move one page'],
      ['Home / End', 'First / last column'],
      ['Ctrl+Home / Ctrl+End', 'First / last cell (End of a limited result loads more rows)'],
      ['Ctrl+A', 'Select all cells'],
      ['Ctrl+V', 'Paste into the selected cells (editable results)', "No need to open the cell first. One value goes into every selected cell; a block copied from Excel or the grid fills from the top-left selected cell. Text with several lines asks: all in this cell, or one line per row. NULL pastes NULL. Nothing is written until you click Save."],
      ['Ctrl+C', 'Copy the selected cells (paste into Excel, Teams)', "One cell is copied exactly, line breaks included. Several cells paste as a table with borders into Excel, Teams and Outlook, and as tab-separated text into editors (Settings: Copy cells as a table with borders). Generate SQL\u2026 gives the rows as INSERT / UPDATE / DELETE; for INSERT you choose the columns."],
      ['Ctrl+Shift+C', 'Copy with column headers'],
      ['Pin (button above the grid)', 'Keep this result while you run other queries', "Stacked view: pinned results stay on top, new results come below; the arrow folds one to a line. Tabs view: pinned results are at the top right. Up to 5 per query tab, × unpins. A pinned result is a view-only copy and is gone when you close the query tab or Rowlight."],
      ['F2 / Enter / typing', 'Edit the cell (editable results only)', "Works when the result comes from one table with a primary key and read-only is off. Changes are only saved when you click Save."],
      ['Edit an ENUM cell', 'Pick from the list of allowed values', "Type a few letters to filter, ↑ ↓ and Enter to choose. Any other value is refused, so the column cannot become blank by mistake."],
      ['⧉ Duplicate', 'Copy the selected rows as new rows', "The primary key stays empty. A cell with an orange frame would be refused, e.g. a copied number that must be unique. If your WHERE hides the saved rows, Show the new rows opens them."],
      ['Delete', 'Set the cell to NULL (editable results only)'],
      ['Alt+Enter', 'While editing: new line (opens the large editor)', "Values with several lines always open in the large editor, so their line breaks are kept. Ctrl+Enter there: OK. Or right-click → Edit in a larger box."],
      ['Enter', 'While editing: save and move down'],
      ['Tab / Shift+Tab', 'While editing: save and move right / left'],
      ['Esc', 'While editing: cancel'],
      ['Double-click a cell', 'Open the full value (editable results: edit it). JSON values open formatted', "JSON is shown one value per line; \"As stored\" shows the raw text. Copy copies what you see."],
      ['Right-click a cell', 'Filter = this value, Exclude this value, Copy value, Copy as condition', "Filter keeps only rows with that value (Exclude hides them); each filter shows as a chip above the grid with × to remove it. Copy as condition gives loan_id = '2705820' for a WHERE clause."],
      ['Click a column name', 'Select the whole column (Shift+Click: several columns), then Ctrl+C'],
      ['⇅ arrow on a column name', 'Sort (click again: reverse, third click: off)'],
      ['{} on a column name', 'JSON column: show each key as its own column', "Appears on columns holding JSON. The keys become columns (payload.UTR, payload.UDF20…) you can filter, sort, copy and export. Click {} again to hide them."],
      ['Double-click a pivot number', 'See the rows behind it', "The rows view opens filtered to that group, with a bar: Back to pivot (your setup is kept) or Show all rows."],
      ['⊞ Pivot', 'Pivot like Excel: Filters, several Rows (with sub-totals), Columns and Values (Count / Sum / Avg / Min / Max)', "Works on the rows shown (after filters). If the result was limited, Load all rows first, or Open as SQL for a GROUP BY on the whole table. The pivot is a normal grid: copy, export, filter."],
      ['Select several cells', 'Count, Sum, Avg, Min, Max below the grid', "Like Excel's status bar. Click a number there to copy it."],
    ],
  },
  {
    title: 'Right-click menu in the editor',
    items: [
      ['☆ Save this query', 'Save the query under the cursor with a name (also the ☆ Save button)', "Find it again with Ctrl+P. In a tab opened from a saved query, ☆ Save offers Update or Save as new."],
      ['⇄ Compare with another connection…', 'Run the query on two connections and show the differences'],
      ["Make a list: 'a', 'b', 'c'", 'Turn the selected lines (one value per line) into a quoted list', "For IN (…). Pasting such a list after IN ( or = does this automatically."],
      ['JSON: format (indent)', 'Lay out JSON one value per line (same as Ctrl+Shift+F on JSON)'],
      ['JSON: one line', 'Put JSON back on one line'],
      ['Format Document', 'Format the whole script (Ctrl+Shift+F)'],
    ],
  },
  {
    title: 'View',
    items: [
      ['Ctrl+= / Ctrl+-', 'Zoom in / out'],
      ['Ctrl+0', 'Reset zoom'],
      ['Ctrl+Mouse wheel', 'Zoom in / out'],
      ['F1 / Ctrl+/', 'This list of shortcuts (Ctrl+/ outside the editor)'],
      ['F12', 'Developer tools'],
      ['Ctrl+Shift+R', 'Reload the window'],
    ],
  },
];

/** "ctrl shift alt", "Ctrl+Shift+Alt" and "box select" all match: every word must appear somewhere. */
function matches(text: string, query: string): boolean {
  const hay = text.toLowerCase().replace(/[+]/g, ' ');
  return query.toLowerCase().replace(/[+]/g, ' ').split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
}

export function ShortcutsDialog({ onClose }: { onClose(): void }) {
  const [q, setQ] = useState('');
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { input.current?.focus(); }, []);
  const s = q.trim().toLowerCase();
  const groups = GROUPS.map((g) => ({
    ...g,
    items: s ? g.items.filter(([k, w, how]) => matches(k + ' ' + w + ' ' + (how ?? '') + ' ' + g.title, s)) : g.items,
  })).filter((g) => g.items.length);

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="modal shortcuts" onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}>
        <h3>⌨ Keyboard shortcuts</h3>
        <input ref={input} className="shortcuts-search" placeholder="Search shortcuts… (e.g. copy, box, ctrl shift alt)" value={q} onChange={(e) => setQ(e.target.value)} />
        {isMac && <p className="muted small">On a Mac, use <b>⌘ Command</b> or Ctrl where this list says Ctrl (next / previous tab: Ctrl+Tab only), and ⌥ Option for Alt.</p>}
        <div className="shortcuts-body">
          {groups.length === 0 && <div className="muted pad">No shortcut matches “{q}”.</div>}
          {groups.map((g) => (
            <div key={g.title} className="shortcuts-group">
              <h4>{g.title}</h4>
              <table>
                <tbody>
                  {g.items.map(([k, w, how]) => (
                    <tr key={k + w}>
                      <td className="keys">{k.split(' / ').map((part, i) => (
                        <React.Fragment key={i}>{i > 0 && ' / '}<span className="combo">{part.split('+').map((key, j) => (
                          <React.Fragment key={j}>{j > 0 && '+'}<kbd>{key}</kbd></React.Fragment>
                        ))}</span></React.Fragment>
                      ))}</td>
                      <td>{w}{how && <div className="shortcut-how">{how}</div>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </div>
        <div className="modal-actions"><span className="muted small">F1 or Ctrl+/ opens this list</span><span className="spacer" /><button onClick={onClose}>Close</button></div>
      </div>
    </div>
  );
}
