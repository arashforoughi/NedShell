import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Plus, Search } from 'lucide-react';

export interface SearchableOption {
  value: string;
  label: string;
  sublabel?: string;
  keywords?: string;
}

interface SearchableSelectProps {
  value: string;
  onChange: (value: string) => void;
  options: SearchableOption[];
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  size?: 'sm' | 'md';
  className?: string;
  menuClassName?: string;
  disabled?: boolean;
  createActionLabel?: string;
  onCreateAction?: () => void;
}

export function SearchableSelect({
  value,
  onChange,
  options,
  placeholder = 'Select an option...',
  searchPlaceholder = 'Search...',
  emptyText = 'No matching items',
  size = 'md',
  className = '',
  menuClassName = '',
  disabled = false,
  createActionLabel,
  onCreateAction,
}: SearchableSelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlightIdx, setHighlightIdx] = useState(0);
  const [dropUp, setDropUp] = useState(false);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const selectedOption = useMemo(
    () => options.find((o) => o.value === value) ?? null,
    [options, value]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (o) =>
        o.label.toLowerCase().includes(q) ||
        (o.sublabel && o.sublabel.toLowerCase().includes(q)) ||
        (o.keywords && o.keywords.toLowerCase().includes(q))
    );
  }, [options, query]);

  useEffect(() => {
    setHighlightIdx(0);
  }, [query, open]);

  useEffect(() => {
    if (!open) return;
    const onDocMouseDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocMouseDown);
    return () => document.removeEventListener('mousedown', onDocMouseDown);
  }, [open]);

  const toggleOpen = () => {
    if (disabled) return;
    setOpen((prev) => {
      const next = !prev;
      if (next) {
        setQuery('');
        if (rootRef.current) {
          const rect = rootRef.current.getBoundingClientRect();
          setDropUp(window.innerHeight - rect.bottom < 250 && rect.top > 250);
        }
        window.setTimeout(() => {
          searchInputRef.current?.focus();
        }, 10);
      }
      return next;
    });
  };

  const handleSelect = (val: string) => {
    onChange(val);
    setOpen(false);
    setQuery('');
  };

  const triggerHeight = size === 'sm' ? 'h-8 text-xs px-2.5' : 'h-10 text-sm px-3';

  return (
    <div ref={rootRef} className={`relative ${className}`}>
      <button
        type="button"
        disabled={disabled}
        onClick={toggleOpen}
        className={`flex w-full items-center justify-between gap-2 rounded-lg border bg-slate-950 text-left transition-colors focus:outline-none disabled:opacity-50 ${triggerHeight} ${
          open
            ? 'border-indigo-500 ring-1 ring-indigo-500/30'
            : 'border-slate-700/90 hover:border-slate-600'
        }`}
      >
        <span
          className={`min-w-0 flex-1 truncate ${
            selectedOption ? 'text-white' : 'text-slate-400'
          }`}
        >
          {selectedOption ? selectedOption.label : placeholder}
        </span>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-slate-400 transition-transform ${
            open ? 'rotate-180 text-indigo-400' : ''
          }`}
        />
      </button>

      {open && (
        <div
          className={`absolute left-0 right-0 z-50 min-w-[230px] overflow-hidden rounded-lg border border-slate-700 bg-slate-900 shadow-2xl shadow-black/80 ${
            dropUp ? 'bottom-full mb-1' : 'top-full mt-1'
          } ${menuClassName}`}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center gap-2 border-b border-slate-800 bg-slate-950 px-2.5 py-2">
            <Search className="h-3.5 w-3.5 shrink-0 text-cyan-400" />
            <input
              ref={searchInputRef}
              type="text"
              value={query}
              placeholder={searchPlaceholder}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault();
                  e.stopPropagation();
                  setOpen(false);
                } else if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setHighlightIdx((i) =>
                    filtered.length > 0 ? (i + 1) % filtered.length : 0
                  );
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setHighlightIdx((i) =>
                    filtered.length > 0 ? (i - 1 + filtered.length) % filtered.length : 0
                  );
                } else if (e.key === 'Enter' && filtered[highlightIdx]) {
                  e.preventDefault();
                  handleSelect(filtered[highlightIdx].value);
                }
              }}
              className="w-full bg-transparent text-xs text-white placeholder:text-slate-500 focus:outline-none"
            />
            <span className="shrink-0 font-mono text-[10px] text-slate-500">
              {filtered.length}
            </span>
          </div>

          <div className="max-h-56 overflow-y-auto py-1">
            {filtered.length === 0 ? (
              <div className="px-3 py-3 text-center text-xs text-slate-500">
                {emptyText}
              </div>
            ) : (
              filtered.map((opt, idx) => {
                const isSelected = opt.value === value;
                const isHighlighted = idx === highlightIdx;
                return (
                  <button
                    key={`${opt.value}-${idx}`}
                    type="button"
                    onMouseEnter={() => setHighlightIdx(idx)}
                    onClick={() => handleSelect(opt.value)}
                    className={`flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left transition-colors ${
                      isSelected
                        ? 'bg-indigo-600/25 text-white'
                        : isHighlighted
                        ? 'bg-slate-800 text-white'
                        : 'text-slate-200 hover:bg-slate-800/80'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-medium">{opt.label}</div>
                      {opt.sublabel && (
                        <div className="truncate font-mono text-[10px] text-slate-400">
                          {opt.sublabel}
                        </div>
                      )}
                    </div>
                    {isSelected && (
                      <Check className="h-3.5 w-3.5 shrink-0 text-indigo-400" />
                    )}
                  </button>
                );
              })
            )}
          </div>

          {createActionLabel && onCreateAction && (
            <div className="border-t border-slate-800 bg-slate-950/90 p-1">
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  setQuery('');
                  onCreateAction();
                }}
                className="flex w-full items-center gap-1.5 rounded-md px-2.5 py-1.5 text-left text-xs font-medium text-emerald-300 hover:bg-emerald-500/15"
              >
                <Plus className="h-3.5 w-3.5 shrink-0" />
                <span>{createActionLabel}</span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
