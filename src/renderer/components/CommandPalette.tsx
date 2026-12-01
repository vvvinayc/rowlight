// Command palette (Ctrl+Shift+P): type part of any action and press Enter, like VS Code.

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Icon, type IconName } from './Icon';

export interface Command {
  id: string;
  label: string;
  /** Group shown on the right, e.g. "Query", "View". */
  group: string;
  keys?: string;
  icon?: IconName;
  disabled?: boolean;
  run(): void;
}

export function CommandPalette({ commands, onClose }: { commands: Command[]; onClose(): void }) {
  const [q, setQ] = useState('');
  const [pick, setPick] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const list = useMemo(() => commands.filter((c) => !c.disabled && words.every((w) => (c.label + ' ' + c.group + ' ' + (c.keys ?? '')).toLowerCase().includes(w))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [commands, q]);
  useEffect(() => setPick(0), [q]);
  useEffect(() => { listRef.current?.querySelector('.palette-item.picked')?.scrollIntoView({ block: 'nearest' }); }, [pick]);
  const run = (c: Command | undefined) => { if (!c) return; onClose(); setTimeout(() => c.run(), 0); };
  return (
    <div className="modal-backdrop palette-backdrop" onMouseDown={onClose}>
      <div className="modal palette" onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') { e.stopPropagation(); onClose(); }
          else if (e.key === 'ArrowDown') { e.preventDefault(); setPick((p) => Math.min(list.length - 1, p + 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setPick((p) => Math.max(0, p - 1)); }
          else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); run(list[pick]); }
        }}>
        <input autoFocus className="shortcuts-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Type an action… (format, compare, export, rows 500, dark theme)" />
        <div className="palette-list" ref={listRef}>
          {list.length === 0 && <div className="muted pad">No action matches “{q}”.</div>}
          {list.map((c, i) => (
            <div key={c.id} className={'palette-item' + (i === pick ? ' picked' : '')} onMouseEnter={() => setPick(i)} onClick={() => run(c)}>
              <span className="menu-icon">{c.icon && <Icon name={c.icon} />}</span>
              <span className="menu-label">{c.label}</span>
              {c.keys && <kbd>{c.keys}</kbd>}
              <span className="menu-hint">{c.group}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
