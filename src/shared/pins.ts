// Pinned results: copies of a query result that stay in their own tab while new queries run. Pure, unit tested.

import type { ResultSet } from './types';

export const MAX_PINS = 5;

export interface PinnedResult {
  id: number;
  /** Main table of the query, or "Result". */
  label: string;
  /** When the query ran (ms). */
  at: number;
  /** The result as it was when pinned: later loads and saves do not change it. */
  rs: ResultSet;
  /** The result on screen it was made from, to show its pin button as on. */
  source: ResultSet;
}

/** Adds a pin; null when there are MAX_PINS already (nothing is dropped silently). */
export function addPin(pins: PinnedResult[], source: ResultSet, label: string, at: number, more: boolean): PinnedResult[] | null {
  if (pins.some((p) => p.source === source)) return pins;
  if (pins.length >= MAX_PINS) return null;
  const id = Math.max(0, ...pins.map((p) => p.id)) + 1;
  // Pins are a record of what the query returned: no editing, so nothing old can be saved over newer data.
  const rs: ResultSet = { ...source, rows: [...source.rows], limitApplied: more, edit: undefined };
  return [...pins, { id, label, at, rs, source }];
}

/** 10:42:05 (with seconds: the same query is often run twice within a minute). */
export function pinTime(at: number): string {
  const d = new Date(at);
  return [d.getHours(), d.getMinutes(), d.getSeconds()].map((n) => String(n).padStart(2, '0')).join(':');
}
