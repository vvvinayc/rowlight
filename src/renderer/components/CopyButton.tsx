// The one copy button used everywhere: after a click it shows a tick for a moment, or that the copy failed.

import React, { useEffect, useRef, useState } from 'react';
import { errorText } from '../api';
import { copyText } from '../clipboard';
import { Icon } from './Icon';

interface Props {
  /** The text to copy, or a function that does the copy itself (and throws when it fails). */
  copy: string | (() => Promise<unknown>);
  /** Only an icon (next to a name). */
  icon?: boolean;
  className?: string;
  title?: string;
  disabled?: boolean;
  children?: React.ReactNode;
}

export function CopyButton({ copy, icon, className, title, disabled, children = 'Copy' }: Props) {
  const [state, setState] = useState<'ok' | 'failed' | null>(null);
  const [error, setError] = useState('');
  const timer = useRef<number | undefined>(undefined);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; window.clearTimeout(timer.current); }; }, []);

  async function click() {
    let next: 'ok' | 'failed' = 'ok';
    let why = '';
    try { await (typeof copy === 'string' ? copyText(copy) : copy()); } catch (e) { next = 'failed'; why = errorText(e); }
    if (!alive.current) return;
    setState(next);
    setError(why);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setState(null), next === 'ok' ? 1500 : 4000);
  }

  const label = state === 'ok' ? '✓ Copied' : state === 'failed' ? '✕ Not copied' : null;
  return (
    <button type="button" disabled={disabled} onClick={click} aria-label={icon ? label ?? title : undefined}
      className={'copy-btn' + (icon ? ' copy-icon' : '') + (state ? ' ' + state : '') + (className ? ' ' + className : '')}
      title={state === 'failed' ? error : title}>
      {icon ? <Icon name={state === 'ok' ? 'check' : state === 'failed' ? 'close' : 'copy'} /> : label ?? children}
    </button>
  );
}
