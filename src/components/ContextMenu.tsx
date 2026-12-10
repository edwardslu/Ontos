import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

export interface ContextMenuItem {
  id: string;
  label: string;
  icon?: ReactNode;
  danger?: boolean;
  disabled?: boolean;
  dividerBefore?: boolean;
  onSelect: () => void;
}

interface ContextMenuProps {
  open: boolean;
  x: number;
  y: number;
  heading?: string;
  items: ContextMenuItem[];
  onClose: () => void;
}

export function ContextMenu({
  open,
  x,
  y,
  heading,
  items,
  onClose,
}: ContextMenuProps) {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState({ left: x, top: y });

  useLayoutEffect(() => {
    if (!open) return;
    const el = menuRef.current;
    const width = el?.offsetWidth ?? 230;
    const height = el?.offsetHeight ?? 280;
    const clampedLeft = Math.max(8, Math.min(x, window.innerWidth - width - 8));
    const clampedTop = Math.max(8, Math.min(y, window.innerHeight - height - 8));
    setPos({ left: clampedLeft, top: clampedTop });
  }, [open, x, y, items.length]);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    const handleScroll = () => onClose();

    window.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('scroll', handleScroll, true);
    return () => {
      window.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, [open, onClose]);

  if (!open || items.length === 0) return null;

  return (
    <div
      ref={menuRef}
      role="menu"
      aria-label={heading ? `${heading} actions` : 'Context menu'}
      style={{ left: `${pos.left}px`, top: `${pos.top}px` }}
      className="fixed z-50 min-w-[220px] max-w-[280px] rounded-xl border border-slate-200 bg-white py-1.5 shadow-xl dark:border-slate-700 dark:bg-slate-900"
    >
      {heading && (
        <div className="truncate border-b border-slate-100 px-3 py-1.5 text-[11px] font-semibold text-slate-500 dark:border-slate-800 dark:text-slate-400">
          {heading}
        </div>
      )}
      {items.map((item) => (
        <div key={item.id}>
          {item.dividerBefore && (
            <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
          )}
          <button
            type="button"
            role="menuitem"
            disabled={item.disabled}
            onClick={() => {
              onClose();
              item.onSelect();
            }}
            className={`flex w-full items-center gap-2.5 px-3 py-1.5 text-left text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
              item.danger
                ? 'text-red-700 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/50'
                : 'text-slate-700 hover:bg-slate-100 hover:text-slate-950 dark:text-slate-200 dark:hover:bg-slate-800 dark:hover:text-white'
            }`}
          >
            {item.icon && (
              <span className="inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center">
                {item.icon}
              </span>
            )}
            <span className="truncate">{item.label}</span>
          </button>
        </div>
      ))}
    </div>
  );
}
