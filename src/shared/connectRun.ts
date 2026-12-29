// "Connect & Run": Run on a tab whose connection is off connects first. Pure logic, see test/connectRun.test.ts.

import { checkReadOnly, splitStatements, type Dialect } from '../main/sqlSafety';
import { defaultReadOnlyForName } from './defaults';

/** The statements that can change something: everything read-only mode would block. */
export function writesIn(sql: string, dialect: Dialect): string[] {
  return splitStatements(sql, dialect).filter((s) => checkReadOnly(s, dialect) !== null);
}

const SHOWN = 400;

/**
 * The question before SQL runs on a PROD / DR connection that Run has just opened.
 * Null: nothing to ask (another kind of connection, read-only, or the SQL only reads).
 */
export function liveQuestion(name: string, readOnly: boolean, sql: string, dialect: Dialect, warning?: string): { title: string; text: string; okText: string } | null {
  if (readOnly || !defaultReadOnlyForName(name)) return null;
  const writes = writesIn(sql, dialect);
  if (!writes.length) return null;
  const first = writes[0].length > SHOWN ? writes[0].slice(0, SHOWN).trimEnd() + ' …' : writes[0];
  const more = writes.length > 1 ? `\n\n… and ${writes.length - 1} more statement${writes.length > 2 ? 's' : ''} that can change data` : '';
  return {
    title: `Run this on ${name}?`,
    text: `Rowlight has just connected to ${name}. This SQL can change data there:\n\n${first}${more}${warning ? `\n\n⚠ ${warning}` : ''}`,
    okText: 'Run it',
  };
}

export type RunButton = { label: string; disabled: boolean };

/** Text and state of the Run button. `auto`: the setting "Connect when you press Run". */
export function runButton(s: { connected: boolean; connecting: boolean; running: boolean; auto: boolean }): RunButton {
  if (s.connected) return { label: 'Run', disabled: s.running };
  if (s.connecting) return { label: 'Connecting…', disabled: true };
  return s.auto ? { label: 'Connect & Run', disabled: s.running } : { label: 'Run', disabled: true };
}
