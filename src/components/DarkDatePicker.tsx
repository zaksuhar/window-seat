import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Calendar, ChevronLeft, ChevronRight } from 'lucide-react';

interface DarkDatePickerProps {
  value: string; // YYYY-MM-DD
  onChange: (nextIso: string) => void;
  ariaLabel?: string;
}

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

function parseIsoDate(iso: string): { year: number; month: number; day: number } {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) {
    return {
      year: Number(m[1]),
      month: Math.max(0, Math.min(11, Number(m[2]) - 1)),
      day: Number(m[3]),
    };
  }
  const now = new Date();
  return { year: now.getFullYear(), month: now.getMonth(), day: now.getDate() };
}

function toIsoDate(year: number, month: number, day: number): string {
  return `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export const DarkDatePicker: React.FC<DarkDatePickerProps> = ({
  value,
  onChange,
  ariaLabel = 'Flight departure date',
}) => {
  const [open, setOpen] = useState(false);
  const parsed = useMemo(() => parseIsoDate(value), [value]);
  const [viewYear, setViewYear] = useState(parsed.year);
  const [viewMonth, setViewMonth] = useState(parsed.month);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setViewYear(parsed.year);
    setViewMonth(parsed.month);
  }, [parsed.year, parsed.month]);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent | TouchEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  const todayIso = useMemo(() => {
    const now = new Date();
    return toIsoDate(now.getFullYear(), now.getMonth(), now.getDate());
  }, []);

  const todayYear = useMemo(() => new Date().getFullYear(), []);
  const displayLabel = `${SHORT_MONTHS[parsed.month]} ${parsed.day}, ${parsed.year}`;
  const compactLabel =
    parsed.year === todayYear
      ? `${SHORT_MONTHS[parsed.month]} ${parsed.day}`
      : `${SHORT_MONTHS[parsed.month]} ${parsed.day} '${String(parsed.year).slice(-2)}`;

  const calendarCells = useMemo(() => {
    const firstDow = new Date(viewYear, viewMonth, 1).getDay();
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const prevMonthDays = new Date(viewYear, viewMonth, 0).getDate();

    const cells: Array<{ iso: string; day: number; inCurrentMonth: boolean }> = [];
    for (let i = firstDow - 1; i >= 0; i--) {
      const d = prevMonthDays - i;
      const pm = viewMonth === 0 ? 11 : viewMonth - 1;
      const py = viewMonth === 0 ? viewYear - 1 : viewYear;
      cells.push({ iso: toIsoDate(py, pm, d), day: d, inCurrentMonth: false });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      cells.push({ iso: toIsoDate(viewYear, viewMonth, d), day: d, inCurrentMonth: true });
    }
    const trailing = (7 - (cells.length % 7)) % 7;
    for (let d = 1; d <= trailing; d++) {
      const nm = viewMonth === 11 ? 0 : viewMonth + 1;
      const ny = viewMonth === 11 ? viewYear + 1 : viewYear;
      cells.push({ iso: toIsoDate(ny, nm, d), day: d, inCurrentMonth: false });
    }
    return cells;
  }, [viewYear, viewMonth]);

  const stepMonth = (delta: number) => {
    const next = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(next.getFullYear());
    setViewMonth(next.getMonth());
  };

  return (
    <div ref={containerRef} className="relative flex-1 min-w-0 sm:min-w-[126px]">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={ariaLabel}
        aria-expanded={open}
        className={`w-full min-h-[40px] px-2 sm:px-3 rounded-xl border text-[11.5px] sm:text-[12px] font-mono-tabular font-medium flex items-center justify-between gap-1 sm:gap-2 min-w-0 transition cursor-pointer ${
          open
            ? 'bg-white/[0.12] border-[#38BDF8]/65 text-white'
            : 'bg-white/[0.06] border-white/10 hover:bg-white/[0.1] text-white'
        }`}
      >
        <span className="whitespace-nowrap truncate sm:hidden">{compactLabel}</span>
        <span className="whitespace-nowrap hidden sm:inline">{displayLabel}</span>
        <Calendar className="w-3.5 h-3.5 text-white/60 shrink-0" />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Choose flight date"
          className="absolute right-0 top-[calc(100%+6px)] z-[60] w-[272px] max-w-[calc(100vw-32px)] rounded-2xl bg-[#0D0F14]/98 backdrop-blur-2xl border border-white/15 shadow-[0_20px_56px_rgba(0,0,0,0.95)] p-3 space-y-2.5"
        >
          {/* Month / Year Navigation */}
          <div className="flex items-center justify-between gap-2 px-0.5">
            <span className="text-[13px] font-bold text-white tracking-tight">
              {MONTH_NAMES[viewMonth]} {viewYear}
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => stepMonth(-1)}
                aria-label="Previous month"
                className="w-7 h-7 rounded-full bg-white/[0.07] hover:bg-white/[0.15] flex items-center justify-center text-white/80 hover:text-white transition"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => stepMonth(1)}
                aria-label="Next month"
                className="w-7 h-7 rounded-full bg-white/[0.07] hover:bg-white/[0.15] flex items-center justify-center text-white/80 hover:text-white transition"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Weekday Headers */}
          <div className="grid grid-cols-7 gap-0.5 text-center">
            {WEEKDAYS.map((w, idx) => (
              <div
                key={`${w}-${idx}`}
                className="text-[10px] font-bold uppercase tracking-wider text-white/40 py-1"
              >
                {w}
              </div>
            ))}
          </div>

          {/* Day Grid */}
          <div className="grid grid-cols-7 gap-0.5">
            {calendarCells.map((cell) => {
              const isSelected = cell.iso === value;
              const isToday = cell.iso === todayIso;
              return (
                <button
                  key={cell.iso}
                  type="button"
                  onClick={() => {
                    onChange(cell.iso);
                    setOpen(false);
                  }}
                  className={`h-8 w-full rounded-full text-[11.5px] font-mono-tabular font-semibold flex items-center justify-center transition ${
                    isSelected
                      ? 'bg-[#38BDF8] text-black font-bold shadow-[0_0_12px_rgba(56,189,248,0.45)]'
                      : isToday
                      ? 'bg-white/[0.12] text-white ring-1 ring-white/25 hover:bg-white/[0.2]'
                      : cell.inCurrentMonth
                      ? 'text-white/90 hover:bg-white/[0.1]'
                      : 'text-white/28 hover:bg-white/[0.06]'
                  }`}
                >
                  {cell.day}
                </button>
              );
            })}
          </div>

          {/* Quick Footer */}
          <div className="pt-2 border-t border-white/[0.08] flex items-center justify-between">
            <button
              type="button"
              onClick={() => {
                onChange(todayIso);
                setOpen(false);
              }}
              className="text-[11px] font-semibold text-[#38BDF8] hover:text-white px-2 py-1 rounded-lg hover:bg-white/[0.06] transition"
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="text-[11px] font-semibold text-white/60 hover:text-white px-2 py-1 rounded-lg hover:bg-white/[0.06] transition"
            >
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
