// Icons from the "codicon" font that ships with the editor (VS Code's icons): sharp, the same size everywhere and
// coloured by the theme, instead of emojis that look different on each Windows version.

import React, { useEffect, useRef, useState } from 'react';

const CODES = {
  add: 0xea60, keyboard: 0xea65, starEmpty: 0xea6a, warning: 0xea6c, search: 0xea6d, edit: 0xea73, lock: 0xea75,
  close: 0xea76, file: 0xea7b, ellipsis: 0xea7c, newFolder: 0xea80, trash: 0xea81, history: 0xea82, folder: 0xea83,
  goToFile: 0xea94, check: 0xeab2, chevronDown: 0xeab4, chevronRight: 0xeab6, cloudDownload: 0xeac2, colorMode: 0xeac6,
  database: 0xeace, disconnect: 0xead0, stop: 0xead7, fileCode: 0xeae9, filter: 0xeaf1, gear: 0xeaf8, compare: 0xeafd,
  graph: 0xeb03, json: 0xeb0f, kebab: 0xeb10, pin: 0xeb2b, pinned: 0xeba0, play: 0xeb2c, plug: 0xeb2d, refresh: 0xeb37, save: 0xeb4b, server: 0xeb50,
  starFull: 0xeb59, unlock: 0xeb74, zoomIn: 0xeb81, zoomOut: 0xeb82, menu: 0xeb94, runAll: 0xeb9e, export: 0xebac,
  table: 0xebb7, copy: 0xebcc, wand: 0xebcf, layout: 0xebeb, sparkle: 0xec10,
} as const;

export type IconName = keyof typeof CODES;

export function Icon({ name, className, title }: { name: IconName; className?: string; title?: string }) {
  return <span className={'ri' + (className ? ' ' + className : '')} aria-hidden={title ? undefined : true} title={title}>{String.fromCharCode(CODES[name])}</span>;
}

export interface MenuItem {
  label: string;
  icon?: IconName;
  hint?: string;
  disabled?: boolean;
  onClick?(): void;
  /** A separator line before this item. */
  sep?: boolean;
}

/** A button that opens a small dropdown menu. */
export function MenuButton({ items, children, title, className }: { items: MenuItem[]; children: React.ReactNode; title?: string; className?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('mousedown', close, true);
    window.addEventListener('keydown', esc, true);
    return () => { window.removeEventListener('mousedown', close, true); window.removeEventListener('keydown', esc, true); };
  }, [open]);
  return (
    <span className="menu-anchor" ref={ref}>
      <button className={(className ?? '') + (open ? ' active' : '')} title={title} onClick={() => setOpen((v) => !v)}>{children}</button>
      {open && (
        <div className="dropdown">
          {items.map((it, i) => (
            <React.Fragment key={i}>
              {it.sep && <div className="ctx-sep" />}
              <button className="ctx-item" disabled={it.disabled} onClick={() => { setOpen(false); it.onClick?.(); }}>
                <span className="menu-icon">{it.icon && <Icon name={it.icon} />}</span>
                <span className="menu-label">{it.label}</span>
                {it.hint && <span className="menu-hint">{it.hint}</span>}
              </button>
            </React.Fragment>
          ))}
        </div>
      )}
    </span>
  );
}
