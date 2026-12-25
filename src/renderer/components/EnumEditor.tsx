// Cell editor for ENUM columns: only the values the column allows (type to find one, or pick from the list).

import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { enumMatch } from '../../shared/columnRules';

interface Props {
  values: string[];
  nullable: boolean;
  /** The value in the cell now. */
  value: string | null;
  /** The key that opened the editor, when it was opened by typing. */
  typed?: string;
  /** undefined: leave the cell as it is. move: rows / columns to go afterwards. */
  onDone(v: string | null | undefined, move?: [number, number]): void;
  /** Something was typed that the column does not allow. */
  onRefused(text: string): void;
}

export function EnumEditor({ values, nullable, value, typed, onDone, onRefused }: Props) {
  const [text, setText] = useState(typed ?? value ?? '');
  const [searching, setSearching] = useState(typed !== undefined);
  const all: (string | null)[] = nullable ? [...values, null] : values;
  const q = text.trim().toLowerCase();
  const starts = values.filter((v) => v.toLowerCase().startsWith(q));
  const items = searching && q ? [...starts, ...values.filter((v) => !starts.includes(v) && v.toLowerCase().includes(q))] : all;
  const moved = useRef(false); // the marked value was chosen with the arrow keys
  const [at, setAt] = useState(() => (typed !== undefined ? 0 : all.indexOf(value)));
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number; width: number } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const done = useRef(false);
  const finish = (v: string | null | undefined, move?: [number, number]) => { if (!done.current) { done.current = true; onDone(v, move); } };

  // Opened with F2 / double-click: typing replaces the value (it is a search, not an edit of the old text).
  useEffect(() => { if (typed === undefined) input.current?.select(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useLayoutEffect(() => {
    const place = () => {
      const r = input.current?.getBoundingClientRect();
      if (!r) return;
      const below = window.innerHeight - r.bottom;
      setPos({ left: Math.max(4, Math.min(r.left, window.innerWidth - 200)), width: Math.max(160, r.width), ...(below > 200 || below > r.top ? { top: r.bottom + 1 } : { bottom: window.innerHeight - r.top + 1 }) });
    };
    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => { window.removeEventListener('scroll', place, true); window.removeEventListener('resize', place); };
  }, []);
  useEffect(() => { list.current?.querySelector('.current')?.scrollIntoView({ block: 'nearest' }); }, [at, pos]);

  /** Enter / Tab: the marked value; nothing typed or moved: no change. */
  function accept(move: [number, number]) {
    if (searching && !items.length) { onRefused(text); finish(undefined); return; }
    const pick = items[at];
    finish(pick === undefined || pick === value ? undefined : pick, move);
  }

  return (
    <>
      <input ref={input} autoFocus value={text} role="combobox" aria-expanded="true"
        onChange={(e) => { setText(e.target.value); setSearching(true); moved.current = false; setAt(e.target.value.trim() ? 0 : -1); }}
        onBlur={() => {
          // Clicked elsewhere: keep a complete value, never guess from half a word.
          if (done.current) return;
          if (!searching || moved.current) { const v = items[at]; finish(v === undefined || v === value ? undefined : v); return; }
          const v = enumMatch(values, text);
          if (v === undefined && text.trim()) onRefused(text);
          finish(v === value ? undefined : v);
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter') { e.preventDefault(); accept([1, 0]); }
          else if (e.key === 'Tab') { e.preventDefault(); accept([0, e.shiftKey ? -1 : 1]); }
          else if (e.key === 'Escape') { e.preventDefault(); finish(undefined); }
          else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && items.length) {
            e.preventDefault();
            const n = Math.max(0, Math.min(items.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1)));
            moved.current = true;
            setAt(n);
          }
        }} />
      {pos && createPortal(
        <div className="enum-list" ref={list} style={pos} onMouseDown={(e) => e.preventDefault()} role="listbox">
          {items.map((v, i) => (
            <button key={v === null ? '\u0000' : 'v' + v} className={'ctx-item' + (i === at ? ' current' : '') + (v === null ? ' null' : '')} tabIndex={-1}
              role="option" aria-selected={i === at} onClick={() => finish(v === value ? undefined : v, [0, 0])}>{v === null ? 'NULL' : v === '' ? '(empty)' : v}</button>
          ))}
          {!items.length && <div className="muted small enum-none">Not a value of this column</div>}
        </div>, document.body)}
    </>
  );
}
