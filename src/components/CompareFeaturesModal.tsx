import React, { useEffect } from 'react';
import { X, Check } from 'lucide-react';
import { WindowSeatLogo } from './WindowSeatLogo';

interface CompareFeaturesModalProps {
  onClose: () => void;
  onExploreRoute?: () => void;
}

type CellState = 'yes' | 'basic' | 'some' | 'no';

const COMPARISON_ROWS: Array<{
  label: string;
  windowSeat: CellState;
  flighty: CellState;
  seatSites: CellState;
}> = [
  { label: 'Left vs. right scores', windowSeat: 'yes', flighty: 'no', seatSites: 'some' },
  { label: 'Curated landmark timeline', windowSeat: 'yes', flighty: 'no', seatSites: 'some' },
  { label: '3D panned view of sights', windowSeat: 'yes', flighty: 'no', seatSites: 'no' },
  { label: 'Shade & sleep scores', windowSeat: 'yes', flighty: 'no', seatSites: 'some' },
  { label: 'MCP guidance for agents', windowSeat: 'yes', flighty: 'no', seatSites: 'some' },
  { label: 'Offline Airplane-Mode guide', windowSeat: 'yes', flighty: 'yes', seatSites: 'no' },
  { label: 'Flight tracking & delays', windowSeat: 'no', flighty: 'yes', seatSites: 'no' },
  { label: 'Cabin seat & legroom maps', windowSeat: 'basic', flighty: 'no', seatSites: 'yes' },
];

const THEN_VS_NOW = [
  {
    before: 'Static one-line side guesses with zero map or timeline',
    after: 'Curated 3D landmark timeline timed to your flight path',
  },
  {
    before: 'No way to know which side faces harsh sun glare vs. shade',
    after: 'Real-time Left vs. Right shade, sleep, and golden-hour scores',
  },
];

export const CompareFeaturesModal: React.FC<CompareFeaturesModalProps> = ({
  onClose,
  onExploreRoute,
}) => {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const renderCell = (state: CellState, isPrimary = false) => {
    if (state === 'yes') {
      return (
        <span
          className={`inline-flex items-center justify-center w-6 h-6 rounded-full ${
            isPrimary ? 'bg-[#34D399]/20 text-[#34D399]' : 'bg-[#38BDF8]/18 text-[#38BDF8]'
          }`}
          aria-label="Included"
        >
          <Check className="w-3.5 h-3.5 stroke-[2.6]" />
        </span>
      );
    }
    if (state === 'basic' || state === 'some') {
      const text = state === 'some' ? 'Some' : 'Basic';
      return (
        <span
          className="inline-flex items-center justify-center px-2 py-0.5 rounded-full bg-white/[0.08] text-white/65 text-[10px] font-semibold"
          aria-label={text}
        >
          {text}
        </span>
      );
    }
    return (
      <span
        className="inline-flex items-center justify-center w-6 h-6 rounded-full text-white/25 text-xs font-semibold"
        aria-label="Not included"
      >
        ×
      </span>
    );
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-[90] bg-black/80 backdrop-blur-xl flex items-center justify-center p-3.5 sm:p-5 overflow-y-auto"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[560px] ios-glass-card rounded-[26px] p-5 space-y-4 border border-[#263548] shadow-2xl my-auto"
      >
        {/* Header matching Onboarding top brand lockup */}
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-2">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-2xl bg-[#080D16] border border-white/15 flex items-center justify-center shadow-lg shrink-0">
                <WindowSeatLogo className="w-6 h-6" />
              </div>
              <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#38BDF8]">
                Window Seat
              </span>
            </div>
            <div>
              <h2 className="font-display text-[21px] sm:text-[23px] font-bold text-white tracking-tight leading-tight">
                Compare Window Seat to Others
              </h2>
              <p className="text-[12.5px] text-[#94A3B8] mt-1 leading-snug">
                Side-by-side with flight trackers and static seat map sites.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close feature comparison"
            className="w-8 h-8 rounded-full bg-white/[0.09] hover:bg-white/[0.18] flex items-center justify-center text-white/80 hover:text-white transition shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Clean SeatMap.app + Flighty-style Feature Table */}
        <div className="rounded-2xl bg-[#0E1623]/90 border border-[#263548] overflow-hidden">
          <div className="grid grid-cols-[minmax(0,1.7fr)_repeat(3,minmax(0,0.75fr))] items-center gap-1 px-3.5 py-2.5 bg-[#141F2E] border-b border-[#263548] text-center">
            <div className="text-left text-[10px] font-bold uppercase tracking-[0.1em] text-[#64748B]">
              Feature
            </div>
            <div className="text-[10.5px] font-bold uppercase tracking-wider text-[#34D399]">
              Window Seat
            </div>
            <div className="text-[10.5px] font-semibold uppercase tracking-wider text-[#94A3B8]">
              Flighty
            </div>
            <div className="text-[10.5px] font-semibold uppercase tracking-wider text-[#94A3B8]">
              Seat Sites
            </div>
          </div>

          <div className="divide-y divide-[#263548]/60">
            {COMPARISON_ROWS.map((row) => (
              <div
                key={row.label}
                className="grid grid-cols-[minmax(0,1.7fr)_repeat(3,minmax(0,0.75fr))] items-center gap-1 px-3.5 py-2.5 text-center"
              >
                <div className="text-left text-[12.5px] font-medium text-[#F1F5F9] pr-2 leading-snug">
                  {row.label}
                </div>
                <div className="flex justify-center">{renderCell(row.windowSeat, true)}</div>
                <div className="flex justify-center">{renderCell(row.flighty)}</div>
                <div className="flex justify-center">{renderCell(row.seatSites)}</div>
              </div>
            ))}
          </div>
        </div>

        {/* SeatMap.app-Inspired Then vs. Now 2-Card Strip */}
        <div className="space-y-1.5">
          <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#64748B]">
            Then vs. Now
          </div>
          <div className="space-y-1.5">
            {THEN_VS_NOW.map((item) => (
              <div key={item.after} className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                <div className="rounded-xl px-3 py-2 bg-[#F87171]/[0.06] border border-[#F87171]/25">
                  <div className="text-[9.5px] font-bold uppercase tracking-wider text-[#F87171]/80">
                    Old Seat Sites
                  </div>
                  <div className="text-[11px] text-[#94A3B8] leading-snug mt-0.5">
                    {item.before}
                  </div>
                </div>
                <div className="rounded-xl px-3 py-2 bg-[#34D399]/[0.07] border border-[#34D399]/30">
                  <div className="text-[9.5px] font-bold uppercase tracking-wider text-[#34D399]">
                    Window Seat
                  </div>
                  <div className="text-[11px] text-[#F1F5F9] leading-snug mt-0.5">
                    {item.after}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 pt-0.5">
          <span className="text-[10.5px] text-[#64748B] leading-snug">
            Seat Sites include SeatMap, AeroLOPA, and SeatGuru alternatives.
          </span>
          {onExploreRoute && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onExploreRoute();
              }}
              className="px-4 py-2 rounded-full bg-white hover:bg-white/90 text-black text-[12px] font-bold transition whitespace-nowrap shrink-0"
            >
              Explore a Route
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
