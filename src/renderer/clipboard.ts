// Copying to the clipboard, for every copy button, menu item and Ctrl+C. Throws when the copy did not succeed.

import type { Settings } from '../shared/types';
import { cellsToHtml } from '../shared/gridClipboard';
import { api, unwrap } from './api';

/** More cells than this are copied as plain text only: a bordered table of that size makes Excel and Teams hang. */
const MAX_TABLE_CELLS = 50_000;

let asTable = true;
export function setCopySettings(s: Settings) { asTable = s.copyTable !== false; }

export async function copyText(text: string): Promise<void> {
  await unwrap(api.copyText(text));
}

/**
 * Cells as plain text plus a table with borders (Excel, Teams, Outlook and Word use the table; editors use the text).
 * One single cell is plain text only. Returns false when the block was too big for the table.
 */
export async function copyCells(text: string, rows: unknown[][], header: boolean): Promise<boolean> {
  const cells = rows.length * (rows[0]?.length ?? 0);
  const fits = cells <= MAX_TABLE_CELLS;
  await unwrap(api.copyText(text, asTable && fits && cells > 1 ? cellsToHtml(rows, header) : undefined));
  return fits || !asTable;
}
