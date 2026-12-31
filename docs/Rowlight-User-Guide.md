# Rowlight User Guide

Version 0.17.14. Rowlight is a SQL client for Windows, Mac and Linux for **MySQL** and **SQL Server**, with SSH tunnels, a fast results grid, smart offline suggestions and safety for production databases.

Press **F1** in the app at any time for the full keyboard shortcut list with short how-to notes and a search box.

### The window at a glance
- **Top bar:**
  - **+ Query tab**, **★ Saved** and **History**;
  - **☰ Menu**: open / save .sql files, SSH profiles, Settings, shortcuts, zoom, theme, check for updates;
  - on the right, **Type an action…** (the command palette, **Ctrl+Shift+P**) and the theme button.
- **Query toolbar:** **▶ Run** (Ctrl+Enter), run script, cancel, **Rows ▾**, format, ☆ save query, the database, the read-only switch, **⇄ Compare** (when the connection has a partner), and **⋮** for more (Share with Claude, hide results…).
- **Command palette (Ctrl+Shift+P):** type part of any action and press Enter. For example *format*, *compare*, *rows 500*, *dark theme*, *ssh*, *new connection*.
- **Tabs:**
  - after a query runs, a tab is named after its main table, with the connection in front (`KGFS Production · loan_accounts`);
  - **double-click** a tab to give it your own name, which is kept.
- **Status bar** (bottom): the current tab's connection, database, **Read-only / Writes allowed**, the Rows setting and **✦ what is shared with Claude** (click it for the counts, see chapter 16).
- **Starting with no connection:** the welcome screen offers **New connection**, **Import connections**, all actions and the shortcuts.

## Contents

1. Install and update
2. Connections
3. Working with several connections
4. Writing queries
5. Suggestions
6. Running queries
7. Pasting values
8. Parameters (:name)
9. Saved queries
10. Results grid
11. JSON
12. Editing data
13. Compare two connections (LP vs DR)
14. Safety and read-only
15. Security and privacy
16. Share with Claude
17. Settings
18. Keyboard shortcuts
19. Files and troubleshooting

## 1. Install and update

Download the file for your computer from the GitHub release page. The Mac and Linux files are new and may be added later than the Windows one:

| Computer | File | Install |
|---|---|---|
| Windows | `Rowlight-Setup-x.y.z.exe` | Run it. The installer isn't code-signed yet, so SmartScreen may warn: click **More info → Run anyway**. |
| Mac, Apple chip (M1 or newer) | `Rowlight-x.y.z-mac-arm64.dmg` | Open it and drag Rowlight to **Applications**. First start: macOS blocks it because it isn't signed with an Apple certificate; go to **System Settings → Privacy & Security** and click **Open Anyway**. |
| Mac, Intel chip | `Rowlight-x.y.z-mac-x64.dmg` | The same |
| Ubuntu, Debian | `Rowlight-x.y.z-linux-amd64.deb` | `sudo apt install ./Rowlight-x.y.z-linux-amd64.deb` |
| Other Linux | `Rowlight-x.y.z-linux-x86_64.AppImage` | Allow it to run as a program (file properties), then double-click it. |

- **On a Mac**, use **⌘ Command** or Ctrl for the shortcuts in this guide. Next / previous tab is **Ctrl+Tab** only.
- **Linux saves passwords only with a keyring** (GNOME Keyring or KWallet, normally there already). Without one, choose **Ask password every time**; history, open tabs and saved queries are then stored unencrypted.
- **Automatic updates:** Rowlight checks GitHub for a new version when it starts, every hour, when you come back to its window and after the PC wakes up. The new version downloads in the background; a bar appears with **Restart & update**, or it installs the next time you close Rowlight.
- **Mac and Linux:** on a Mac, Rowlight tells you about a new version and **Download** opens the release page; install it as the first time. The Linux `.deb` asks for your password when you click **Restart & update**.
- **Check now:** **Settings → Updates → Check for updates now**. An older version updates straight to the latest one; it doesn't install every version in between.
- Updates keep your connections, settings, history and saved queries.

## 2. Connections

### Add a connection
**+ New** in the left panel. Fill in:

| Field | Notes |
|---|---|
| Name | e.g. `KGFS LP Production`. The name sets the default colour and read-only mode (see below). |
| Type | MySQL or SQL Server |
| Host, Port, Database, User | Database is the default database; you can switch it later in the **DB** list. |
| Password | Saved encrypted, or tick **Ask password every time**. |
| Read-only | On by default for names containing PROD or DR. |
| Colour | **A** = automatic from the name, **∅** = no colour, or pick one. |
| Folder | `Client / Product`, e.g. `KGFS / LP`. Proposed from the name; change it if you like. |
| Compare with | Partner connection for **⇄ Compare** (e.g. LP ↔ DR). |
| SSH tunnel | Connect through a bastion host: password or key; can use a saved **SSH profile**. |

### SSH profiles
**SSH profiles** (top bar) stores a bastion once (host, user, key or password) to reuse in many connections. The server's host key is remembered and checked on every connect.

### Import and export
**Export** writes your connections to a file to share with a colleague (passwords are not included). **Import** shows a preview first; imported connections are read-only unless the file says otherwise.

### Move to a new laptop
**☰ Menu → Move to a new laptop…** puts everything in one file: connections, SSH profiles, saved queries, open tabs and settings. The query history is not in it.

1. **On the old one:** *Export…* and save the file.
   - Tick **Include saved passwords** and choose a passphrase (at least 8 characters): the passwords come along and the whole file is encrypted. Without the passphrase nobody can open it.
   - Without it the file has no passwords, but it is **plain text**: anyone who has it can read the SQL of your tabs and saved queries.
2. **On the new one:** install Rowlight, click **Import from my old laptop…** on the welcome screen (or the same menu) and choose the file. You see what is in it before anything is added. What is there already is not added twice.

SSH key files are not in the file: copy them yourself and check their path in the SSH profile.

### Connect and disconnect
**Connect** on a connection opens a query tab. **⏏** disconnects. **⟳** reloads the table list after schema changes. **✎** edits, **🗑** deletes (with its history). **✦** shares the connection with Claude, or stops sharing. The buttons show under the connection you clicked; right-click any connection for the same actions. Long names are shown in full, and hovering shows the name, folder, user and host.

**You don't have to connect first.** On a tab that is not connected, the Run button says **Connect & Run**. It (or **Ctrl+Enter**) opens the connection and then runs the query.
- While it says **Connecting…**, the **Stop** button calls the run off.
- If connecting fails, you see why and nothing runs.
- **PROD / DR with *Writes allowed*:** if the SQL can change data, Rowlight connects and then asks *Run this on …?* with the SQL shown. This is for every connection with `prod` or `dr` in its name, so also Preprod. A `SELECT` runs without a question.
- The tab keeps the database you picked in it.
- **If a connection drops while a query runs,** Rowlight does not start that query again by itself, because an `UPDATE` or `INSERT` may already have been saved. Check the data, then run it again if needed.
- Rowlight never connects by itself when it starts or when you only open a tab. **Settings → Connect when you press Run** switches this off.

### Browsing
Expand a connection to see databases → tables → columns. Click a table to open `SELECT * FROM table` in a new tab. The **ⓘ** next to a table shows its details (columns, keys, indexes). The search box at the top (**Search connections and tables…**) finds connections by name or folder (`dr` shows every DR connection), and tables in **all** databases of the connected ones. Folders open while you search.

## 3. Working with several connections

### Folders
- **Every connection is in a folder: client first, then product.**
  - The client is the word shared with other connections (`KGFS`).
  - The product is any other word left (`LP`, `Perdix`).
  - Environment words (Prod, DR, UAT, Preprod…) are ignored.
  - Example: `KGFS LP Production` → **KGFS / LP**; `KGFS DR` → **KGFS**.
- **New connections:** the **Folder** field is pre-filled; change it before saving. Existing connections were sorted once; after that Rowlight never moves a connection by itself.
- **New folder:** the **new-folder button** (folder icon) at the top of the connections panel. Type a client name (`ClientC`) or `Client / Product` (`ClientC / Loans`). The empty folder shows *"Drag a connection here"*.
- **Moving:** drag a connection onto a folder, or right-click the connection → **Move to folder…**.
- **Right-click a folder:**
  - **New connection here** (the Folder field is filled in);
  - **New sub-folder…**;
  - **Rename folder…** (its connections move with it);
  - **Delete folder** (only when it's empty).
- Click a folder to open or close it (remembered).
- **Order inside a folder:** Production, DR, UAT, Preprod, Dev. The folder shows how many are connected.

### Tabs

- **Tabs per connection:** each tab belongs to one connection; its name shows in the tab title.
- **Connections on top, tabs below:** when two or more connections have tabs, the top row shows the connections with their number of tabs, and the row below shows only the tabs of the open connection.
  - **Click a connection** to go to the tab you used last there. A filled dot means connected, a ring means not connected.
  - **Right-click it** for a new tab there, **Close all tabs** (asks first), Connect / Disconnect.
  - **Settings → Connections above the tabs** switches this off: all tabs are then in one row, each with its connection in front.
- **Finding a tab:** both rows always scroll to what is open, and the mouse wheel scrolls them. The **number at the right end** lists all open tabs by connection.
- **With the keyboard:**
  - **Ctrl+Tab / Ctrl+Shift+Tab**: next / previous tab of the same connection;
  - **Ctrl+Alt+→ / Ctrl+Alt+←**: next / previous connection, at the tab you used last there.
- **Click a connection on the left** to go to its last-used tab (one opens if it has none). **Ctrl+E** or **+ Query tab** then opens more tabs for that connection. The **SQL** button on a connection always opens a new tab for it.
- **Automatic colours** on tabs, toolbar and the left panel:

| Name contains | Colour |
|---|---|
| UAT, staging, QA, test, SIT | yellow |
| PROD | red |
| DR | orange |
| dev, local | green |

  Change it under **✎ Edit → Colour**.
- **☰ / Ctrl+B** hides or shows the connections panel for more space.
- Open tabs and their text are restored when you start Rowlight again.
- **Closed a tab by mistake?** **Ctrl+Shift+T** (or ☰ Menu → *Reopen closed tab*) brings it back with its text, at its old place. Press again for the one before it. The last 20 closed tabs are kept, also after a restart. **Settings → Keep closed tabs for a while** switches this off and deletes the kept ones.

## 4. Writing queries

- **No `;` needed between queries.** A blank line ends a statement when the next line starts a new one (`SELECT`, `UPDATE`…). It never splits inside brackets, strings or comments, after `UNION` / `AND` / a comma, or between `INSERT INTO t (…)` and its `SELECT`. A faint underline marks a missing `;`; **Ctrl+.** → *Add ;* adds it, and **Format** adds them all.
- **Format (Ctrl+Shift+F or the Format button):** formats the selection, or the whole script. Keywords in capitals, one clause per line. After formatting, the view goes back to the start of the query (no sideways scrolling).
  - **SQL that lost its line breaks:** when a query with `--` comments arrives as one line, the first `--` hides everything after it, so it can be neither formatted nor run. Format then shows where the comments most likely ended, and the formatted result. **Check the comments**, then click **Fix and format**. Nothing changes before that.
- **`*` after columns (MySQL):** `select lads.a, lads.b, * from … lads` is a syntax error in MySQL; Rowlight sends it as `lads.*` (several tables: `a.*, b.*`). The status bar shows *"* sent as lads.*"*. **Ctrl+.** → *Use lads.** writes it into the editor.
- **Box selection like SSMS:** hold **Alt** and drag down several lines, then type once: every line gets it. Keyboard: **Ctrl+Shift+Alt+↓**.
- **Several cursors:** **Ctrl+Click** adds a cursor; **Ctrl+D** selects the next occurrence; **Shift+Alt+I** puts a cursor at the end of each selected line.
- **Open / save .sql files:** **Ctrl+O**, **Ctrl+S**, **Ctrl+Shift+S**.
- **Right-click menu in the editor:** ☆ Save this query, ⇄ Compare with another connection…, Make a list `'a', 'b', 'c'`, JSON: format, JSON: one line, Format Document.

## 5. Suggestions

Suggestions work offline (no AI) and appear as you type, or with **Ctrl+Space**.

- **Tables after FROM / JOIN:** inserted with an alias (`loan_accounts la`).
  - **Your own aliases:** Rowlight learns the alias you write for each table from the queries you run and suggests it: *alias lac (yours)*.
  - **Other databases, database first:** type the start of a database name (`from enc`) and the database is suggested; **Tab** inserts `encoredb.` and the list switches to its tables; type a few letters and **Tab** again (`encoredb.npa_transactions nt`). This works for any database, whichever one is selected in the DB list.
  - Typing part of a **table** name also finds tables in other databases (`from npa_tr` → `encoredb.npa_transactions nt`).
- **Columns after `alias.`:** the columns of that table, most used first.
- **Clause-aware:** different suggestions after `SELECT`, `WHERE`, `GROUP BY` ("all non-aggregated columns"), `ORDER BY` (your `SELECT` aliases), `SET`.
- **JOIN … ON:** join conditions you wrote before (`la.id = lads.loan_id · you used this 12×`), foreign keys, and naming conventions.
- **Functions** with how to use them (`DATE_FORMAT`, `COALESCE`, `TIMESTAMPDIFF`…), and **snippets**: type `sel`, `cnt`, `dup`, `grp`, `top`, `month`, `miss` and press Tab. After you pick a function, column names are suggested for each of its values: `CONCAT(first, second)`.
- Only the statement under the cursor counts, so aliases of other queries in the tab don't get mixed in.
- **Wrong alias warning:** `la.account_number` in a statement that has no `la` gets a warning underline (usually an alias copied from another query).
- **Did you mean…?** An error like `Unknown column 'custmer_id'` offers `customer_id`; one click fixes and runs again.

## 6. Running queries

| Action | How |
|---|---|
| Run the statement under the cursor | **Ctrl+Enter** or **▶ Run** (the statement flashes so you see what ran) |
| Run the selection | Select text, then Ctrl+Enter |
| Run the whole script | **Ctrl+Shift+Enter** or **▶▶ Script** |
| Cancel | **■ Cancel** |
| Hide / show results | **Ctrl+R** or **▾ Hide** |

- **Rows ▾** in the query toolbar sets how many rows a SELECT returns at first: 100, 200, 500, 1000, 5000 or **All**. It applies to every tab (Settings shows the same value). **All** asks first, because big tables can return millions of rows.
- **After a limited result:** **↓ 200 more** loads the next page (also when you scroll to the bottom), and **All rows** loads the rest (it asks after 100,000 rows).
- **Results layout:** **Stacked** (default: every result one below the other, like SSMS) or **Tabs** (one tab per result). The choice is remembered.
- **Pin a result** to keep it: click **Pin** above the grid. The next query doesn't replace it. Useful to compare before and after an update.
  - **Stacked:** pinned results stay on top and new results come below them, so you see both. The small arrow folds a pinned result to one line.
  - **Tabs:** pinned results are at the top right, with the table name and the time the query ran. With three or more there is one **pinned** button with a list.
  - Up to 5 per query tab. **×** or **Unpin** closes it.
  - It is a copy from that moment: view only, without changes you have not saved. You can still filter, sort, pivot, copy and export it.
  - Pinned results are kept in memory only: they are gone when you close the query tab or Rowlight.
- **Messages** shows each statement's time, row count and errors. After `UPDATE` / `DELETE` / `INSERT` it shows what changed (`UPDATE financialForms.x ap · 29 rows affected`), the whole statement from its first line, and **Copy SQL**. The results header says *29 rows affected* instead of *0 rows*.
  - When MySQL stored something else than you wrote (a blank, a cut text), its **warnings** show there with ⚠, and the status bar says so.
- **DB list** in the toolbar switches the database of the tab.
- **History** (top bar): every query you ran on this connection, searchable; click to insert it.

## 7. Pasting values

Copy IDs from Excel, a result or a chat (one per line) and paste:

| Paste after | Result |
|---|---|
| `where loan_id in (` | `('6af45…', '6af5b…', '6afbe…')`; the `)` is added if missing |
| `where loan_id =` | `=` becomes `in (…)`; `<>` becomes `not in (…)` |

- **Quotes follow the column type:** text values always get quotes. Numbers get quotes when the column is a text column (e.g. `loan_id` VARCHAR) and none when it's a number column (INT, BIGINT, DECIMAL). Codes like `007` keep their quotes.
- More than 10 values go one per line.
- **Ctrl+Z** right after pasting gives back the paste exactly as it was.
- Nothing changes inside strings, comments, where no list is expected, or for a single value.
- Also works in the `:ids` value box (see Parameters) and with right-click → **Make a list** on selected lines.
- Switch off: **Settings → Smart features → Pasted list → IN list**.

## 8. Parameters (:name)

Write `where loan_id = :loan` and run. A box asks for `:loan` and shows exactly what will be sent:

- numbers stay numbers, `NULL` is NULL, text gets quotes;
- for `IN (:ids)` type `1,2,3`, or paste a column of values (quoted when the column is text);
- a value starting with `'` or `(` is used exactly as typed;
- the last value of each name is remembered.

`:x` inside strings and comments is ignored, and so are MySQL `@x := 1` and `::` casts. Switch off: **Settings → Smart features → Ask for :name values**.

## 9. Saved queries

- **Save:** put the cursor in a query (or select it), click **☆ Save** in the tab (or right-click → *Save this query*), give it a name.
- **Find:** **Ctrl+P** (or **★ Saved** in the top bar), type a few words of the name, the SQL, the connection it was saved from or that connection's folder (e.g. `kissandhan mobile`, `kgfs lp loan`).
  - **Enter** opens it in a new tab of the current connection.
  - **Ctrl+Enter** opens and runs it.
  - **Insert** puts it at the cursor in the current tab; **🗑** deletes.
  - **✎ Edit** changes the name and the SQL (in a SQL editor with colours; **Format**, **Ctrl+S** saves). The use count is kept.
- **Update from a tab:** a tab opened from a saved query remembers it. Change the SQL and click **☆ Save**: **Update “name”** replaces the saved SQL, **Save as new** (with another name) keeps both.
- Most-used queries come first. Saved queries are stored encrypted on this PC.
- **Export… / Import…** (at the bottom of the list) share them with a colleague or another PC:
  - Export writes the queries shown (type a search first to export only some) to a .json file. **The file is plain text, not encrypted.**
  - Import adds the new ones and skips those you already have. If a name exists with different SQL, it asks: **Keep both** (the imported one becomes `name (2)`) or **Replace mine**.

## 10. Results grid

**Selecting and copying**

| Action | How |
|---|---|
| Select a cell / extend | Click / Shift+Click, arrow keys, Shift+arrows |
| Select a whole row | Click its **row number** (Shift+Click or drag for several) |
| Select a whole column | Click its **name** (Shift+Click for several columns), then Ctrl+C |
| Select everything | Click **#** (top left) or Ctrl+A |
| Copy | **Ctrl+C** (paste into Excel, Teams); **Ctrl+Shift+C** with column names |
| Paste into cells | **Ctrl+V** on selected cells (editable results, see Editing data) |
| See the full value | Double-click a cell |

**Copied cells paste as a table with borders** into Excel, Teams, Outlook and Word. With **Ctrl+Shift+C** the first row is a bold, shaded heading. Text columns stay text in Excel, so leading zeros and long numbers are kept. Excel doesn't widen its columns when you paste: if a date shows as `########`, double-click the line between the column letters. Editors and Notepad get plain text, and so does a single cell. More than 50,000 cells are copied without borders. Switch it off in **Settings → Copy cells as a table with borders**.

**Every copy button** shows **✓ Copied** when the copy worked, or **✕ Not copied** when it didn't.

**Filtering and sorting**
- **Filter all columns…** box: quick text filter over every column.
- **filter** row under the column names: per-column filter.
- **Right-click a cell:**
  - **Filter: column = value** keeps only rows with that value;
  - **Exclude: column ≠ value** hides them;
  - each shows as a chip above the grid, and **×** removes it (NULL works too);
  - **Copy value**;
  - **Copy as condition** gives `loan_id = '2705820'` for a WHERE.
- Sort with the **⇅ arrow** on a column name (shows on hover; again: reverse, third time: off). Clicking the name itself selects the column.
- **Clear filters/sort** resets all of these.

**Totals bar:** select several cells and the bar below the grid shows **Count, Sum, Avg, Min, Max**, like Excel (also for decimals stored as text). Click a number to copy it.

**Pivot (⊞ Pivot):** like an Excel pivot table, without leaving Rowlight.
- **Filters:** **+ add filter**, pick a field, and tick the values to include (with how many rows each has, a search box, Select all / Clear). For example `status: COMPLETED, FAILED`. Nothing ticked means no filter. The note says *Pivot of 338 of 450 rows*.
- **Rows:** one or more fields, e.g. `user_state`, then `bank_name`, then `branch_name`. Each extra field is a level, with a **sub-total** after each group (`INACTIVE Total`) and a grand **Total**.
- **Columns:** none, one or more fields. Their value combinations become columns, e.g. `FIXED_EMI · COMPLETED`.
- **Values:** one or more, side by side, e.g. **Count** and **Sum of principal_balance**. Sum / Average / Min / Max offer only number columns (ids last).
- Fields show as chips: **×** removes one, **+ add** adds one.
- The pivot is a normal grid: copy, export, filter.
- It uses the rows shown (after filters). If the result was limited, the note says so: **Load all rows**, or **Open as SQL** for the same pivot as a `GROUP BY` query on the whole table.
- **Double-click any number** to see the rows behind it. The rows view opens filtered to that group (e.g. *status = COMPLETED, schedule_impact_type = FIXED_TENURE · 75 rows*), with **⊞ Back to pivot** and **Show all rows**.
- **Your setup is remembered:** **✕ Rows view** and back, Back to pivot, or running the same query again all keep the fields and filters.

**Export:** **Export CSV** / **Export Excel** saves the shown rows (after filters and sort). With a row limit, load all rows first.

**Generate SQL…:** `INSERT`, `UPDATE` or `DELETE` statements for the selected rows (or all shown rows), with **Copy** and **Open in new tab**. Nothing is run, so it also works on read-only connections.

For **INSERT** you choose the columns, and the SQL changes as you tick:

- **Auto-generated id** is off at first, so the new row gets its own id. Tick it to keep the same id, for example to copy the row into another database. (On SQL Server, Rowlight then adds the `IDENTITY_INSERT` lines the database asks for.)
- **Version, created / updated columns** are found by their names; **Columns that are NULL** are NULL in every chosen row. Untick them to leave them out.
- The list on the left switches any single column on or off; **All** and **None** do all of them.
- A warning names a column you left out that must have a value.

## 11. JSON

- **Paste JSON into a tab and press Ctrl+Shift+F:** one value per line. Values stay exactly as stored (`655.00` stays `655.00`, long numbers keep every digit). Right-click → **JSON: one line** puts it back on one line. Broken or cut-off JSON is still laid out, with a message giving the line and column of the problem.
- **Double-click a JSON cell:** it opens formatted; **As stored** shows the raw text; **Copy** copies what you see.
- **JSON → columns:** columns holding JSON get a **{}** button on their name. Click it and each key becomes its own column (`payload.UTR`, `payload.UDF20`…) to filter, sort, total, copy and export. Click **{}** again to hide them (editing is off while they are shown).

## 12. Editing data

Results from one table with a primary key are editable when the connection is **not** read-only:

- **F2**, Enter or just typing edits a cell; **Delete** sets NULL; **Esc** cancels.
- **Text with several lines** (e.g. a stored query) keeps its line breaks. Such a value opens in a larger editor (**Ctrl+Enter** = OK, **Esc** = cancel). **Alt+Enter** while editing starts a new line; right-click → **Edit in a larger box…** works for any value.
- **Ctrl+V** pastes without opening the cell, like Excel:
  - one value goes into every selected cell (select several to fill them all);
  - a block copied from Excel or the grid (tabs and lines) fills from the top-left selected cell, across and down;
  - `NULL` pastes NULL;
  - a cell copied from the grid is pasted back exactly, line breaks included;
  - text with several lines from elsewhere asks: **All in this cell** or **One line per row**;
  - cells that can't be edited are skipped, and the status bar says how many.
- **+ Row** adds an empty row right below the selected row, **− Delete row** marks rows for deletion, **⧉ Duplicate** copies the selected rows as new rows right below them (primary key left empty). New rows stay below their row when you sort or filter.
  - Columns the database computes itself, and binary columns, are not copied.
  - A cell with an **orange frame** will probably be refused, e.g. a copied number that must be unique. The reason is in the pending-changes panel.
- **ENUM columns** open a list of the allowed values: type a few letters to filter, **↑ ↓** and **Enter** to choose. Other values are refused, also when pasted.
- **New rows not in the result?** When your query's `WHERE` or row limit leaves out rows you just saved, a green bar says so; **Show the new rows** opens them in a new tab (MySQL).
- **When a save fails** nothing is changed, your edits stay, and the message names the row (`New row 2 of 3: Duplicate entry …`).
- **MySQL without strict mode** stores a blank, a cut text or the nearest number instead of refusing a wrong value. Rowlight then undoes the save and tells you; **Save anyway** accepts it. Tables without transactions (MyISAM) cannot undo; the message says so.
- **Settings → Smart features → Check grid changes when saving** switches these checks off.
- The pending-changes panel has **Show SQL** and **Copy SQL** (copies the INSERT / UPDATE / DELETE statements; nothing is run).
- **Several queries at once:** every result from one table with a primary key is editable, each with its own **Save**. A result that joins tables stays *View only*, and the toolbar says why.
- Changes are only written when you click **Save** (one transaction per result). Only the SELECT behind that result is run again to refresh it, never the rest of the script.
- **Read-only** connections show the data but block all changes.

## 13. Compare two connections (LP vs DR)

Run the same query on two connections and see the differences.

- **Pair once:** ✎ Edit a connection → **Compare with → KGFS DR**. The pairing works both ways. Connections without a partner show no button.
- **Compare:** in the tab, put the cursor in a query and click **⇄ Compare with KGFS DR**. If DR isn't connected it connects in the background (no extra tab), uses the same database, and asks `:parameters` once.
- **Result** (⇄ Compare tab):
  - summary: **≠ different · only in LP · only in DR · = same**;
  - changed cells show both values (◀ first connection, ▶ second);
  - rows on one side only are tinted.
  - Rows are matched by `id` automatically, or by a column you choose under **Match rows by**.
  - **Only differences** is on by default; **Copy** pastes the comparison into Excel or Teams, with borders.
- **Any other connection:** **▾** next to the button, or right-click → *Compare with another connection…*. The choice is remembered.
- **Safe:** only a single `SELECT` / `WITH` query is sent; anything else is refused before running.

## 14. Safety and read-only

- **Read-only connections** (default for PROD / DR names) block INSERT, UPDATE, DELETE and DDL in two ways: Rowlight checks before sending, and the MySQL session itself is set to `READ ONLY`. The **🔒 Read-only** button in the toolbar switches it (with a warning for PROD / DR).
- `UPDATE` / `DELETE` without `WHERE` are underlined and asked about before running.
- Warnings for `JOIN` without `ON` and `SELECT *` on very big tables.
- For production, the strongest protection is a database user that only has `SELECT` rights. Rowlight's read-only mode is a convenience on top of that.

## 15. Security and privacy

| What | How it is stored |
|---|---|
| Passwords | Encrypted with Windows DPAPI (tied to your Windows login), the Mac Keychain or the Linux keyring; never shown to the window |
| Query history, open and closed tab text, saved queries, `:param` values | Encrypted the same way (`history\*.dat`, `private.dat`) |
| Connections (without passwords), settings | Plain files in `%APPDATA%\Rowlight` |
| CSV / Excel exports | Plain files where you choose |
| *Move to a new laptop* file | Where you choose: encrypted with your passphrase, or plain text without passwords |

- The SSH host key of each bastion is checked on every connect (protects against man-in-the-middle).
- The app window is sandboxed with a strict content-security policy, so a value in a result can't run code.
- Not yet: code signing of the installer, and an independent security audit.

## 16. Share with Claude

**✦ Share with Claude** lets Claude (desktop app or Claude Code in VS Code) run **read-only** queries on this connection.

- **Step 1 (once, for all connections):** click **Connect Claude**. It connects the Claude desktop app and Claude Code, whichever are on this PC. Then fully quit the Claude desktop app and open it again; in Claude Code, start a new conversation. New connections need no setup later.
  - **Coming from 0.17.11 or older?** Claude then has one entry, and one running helper program, for each connection. They keep working. **Replace the … entries with one** swaps them for a single one, which also shows far fewer "Rowlight" lines in the Task Manager. Claude may ask for permission again, because the tools have a new name.
  - The helper is started by Claude, also while Rowlight is closed. It cannot reach a database by itself: it only passes questions to Rowlight, for connections you share.
- **Step 2:** click **✦** on the connection (left panel) to start sharing; click it again to stop. The first time, this opens the setup of step 1. **⋮ → Share with Claude** in the toolbar opens the full dialog.
- **Claude activity:** click **✦** in the status bar (or ☰ Menu → Claude activity). It shows how many connections are shared now and, per connection, Claude's queries today and in total, table look-ups, failed queries and the last use. All your connections are listed, each with an on/off switch. Switching on **connects first** when needed, in the background without a new tab; switching off only stops sharing, the connection stays open. The **copy** button next to a name copies the exact name, to tell Claude which connection to use (also: right-click a connection on the left → *Copy name*). **Queries** opens the history with only the queries Claude ran.
  - With several connections shared, Claude has to name the one it wants, and every answer says which connection it came from. A name that is not shared is refused, never replaced by another one.
  - **How long a query of Claude may run:** 5 minutes. **Settings → Time limit for Claude's queries** offers 15 s, 30 s, 1, 2 or 5 minutes; a change counts from the next query. A query over the limit is cancelled in the database. Your own queries have no limit. The Claude desktop app may stop waiting earlier than Rowlight; Rowlight cannot change that.
  - **While Claude runs a query** for more than 2 seconds, the status bar shows the connection, the time and a **Stop** button. The Claude activity window also shows the SQL. Stop cancels the query in the database and tells Claude not to run it again without asking you.
  - When Claude is closed or cancels its request, or you stop sharing, the running query is cancelled in the database too.
  - One query runs at a time per connection; the next one waits. Long queries are better on DR than on Production.
  - The small number next to ✦ on a connection counts Claude's requests (queries and look-ups) since you started sharing.
  - The totals start with the Claude queries still in your history.
- Local only (127.0.0.1), a new secret token each time, read-only on the server too.
- **PROD / DR connections** ask for your OK first: the rows Claude asks for are sent to Claude (Anthropic) and leave this PC. Check your company's data policy before sharing customer data.

## 17. Settings

- **Auto-LIMIT** for SELECTs (0 = off): the same value as **Rows ▾** in the query toolbar.
- **Connections above the tabs** (on by default).
- **Copy cells as a table with borders** (on by default).
- **Keep closed tabs for a while** (on by default).
- **Time limit for Claude's queries** (5 minutes at first).
- **Updates:** automatic or manual, **Check for updates now**.
- **Smart features** (each can be switched off; **All off** switches all of them off):
  - clause-aware suggestions;
  - functions;
  - snippets;
  - learning from history;
  - did-you-mean;
  - safety warnings;
  - no `;` needed (blank line);
  - Ctrl+Enter runs the statement under the cursor;
  - connect when you press Run;
  - `*` after columns means `alias.*`;
  - ask for `:name` values;
  - pasted list → IN list;
  - check grid changes when saving.
- **Theme:** System / Light / Dark (top bar). **Zoom:** A− / A+ or Ctrl+= / Ctrl+− / Ctrl+0.

## 18. Keyboard shortcuts

The most used ones. **F1** shows all of them, with a search box.

| Keys | Action |
|---|---|
| Ctrl+Enter | Run the statement under the cursor (or the selection) |
| Ctrl+Shift+Enter | Run the whole script |
| Ctrl+E / Ctrl+W | New tab / close tab |
| Ctrl+Shift+T | Bring back the closed tab |
| Ctrl+Tab / Ctrl+Shift+Tab | Next / previous tab of this connection |
| Ctrl+Alt+→ / Ctrl+Alt+← | Next / previous connection |
| Ctrl+P | Saved queries |
| Ctrl+Shift+F | Format (SQL or JSON) |
| Ctrl+. | Quick fix on an underlined word |
| Ctrl+Space | Suggestions |
| Ctrl+R | Hide / show results |
| Ctrl+B | Hide / show connections panel |
| Ctrl+O / Ctrl+S | Open / save .sql file |
| Alt+drag | Box selection |
| Ctrl+Click | Add a cursor |
| Ctrl+D | Select next occurrence |
| Ctrl+/ | Comment line |
| Ctrl+F / Ctrl+H | Find / replace |
| Ctrl+C / Ctrl+Shift+C | Copy cells / with headers (grid) |
| F2 | Edit a cell (grid) |
| F1 | All shortcuts |

## 19. Files and troubleshooting

- **Data folder:** `%APPDATA%\Rowlight`:
  - `connections.json`, `settings.json`;
  - `history\*.dat` (encrypted);
  - `private.dat` (encrypted);
  - `logs\renderer.log`.
- **If part of the window breaks** you get an error message with **Try again** and **Copy error**; details go to `logs\renderer.log`. Send that file when reporting a problem.
- **"Not connected" / connection lost:** click **Connect** again on the left; open tabs keep their text.
- **Suggestions missing a new table:** click **⟳** on the connection to reload the table list.
