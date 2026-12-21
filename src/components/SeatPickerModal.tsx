import React, { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { X, Armchair, Sparkles, Check, Compass } from 'lucide-react';
import type { FlightRecord, SeatAssignment } from '../types/flight';
import { getFlightPrimaryTitle, hasRealFlightNumber } from '../utils/flightDisplay';

interface SeatPickerModalProps {
  flight: FlightRecord;
  onConfirmSeat: (seat: SeatAssignment) => void;
  onClose: () => void;
}

interface CabinLayout {
  totalRows: number;
  firstClassEnd: number;
  wingStart: number;
  wingEnd: number;
  leftLetters: string[];
  rightLetters: string[];
  firstLeftLetters: string[];
  firstRightLetters: string[];
}

function getCabinLayout(flight: FlightRecord): CabinLayout {
  const code = `${flight.aircraftCode || ''} ${flight.aircraftType || ''}`.toUpperCase();
  if (/CRJ|E17|E75|E19|ERJ|DASH|DHC|REGIONAL/.test(code)) {
    return {
      totalRows: 20,
      firstClassEnd: 3,
      wingStart: 8,
      wingEnd: 13,
      leftLetters: ['A', 'B'],
      rightLetters: ['C', 'D'],
      firstLeftLetters: ['A'],
      firstRightLetters: ['C', 'D'],
    };
  }
  if (/787|B78|777|B77|350|A35|330|A33|767|B76|WIDEBODY/.test(code)) {
    return {
      totalRows: 42,
      firstClassEnd: 8,
      wingStart: 16,
      wingEnd: 26,
      leftLetters: ['A', 'B', 'C'],
      rightLetters: ['H', 'J', 'K'],
      firstLeftLetters: ['A', 'C'],
      firstRightLetters: ['H', 'K'],
    };
  }
  return {
    totalRows: 32,
    firstClassEnd: 4,
    wingStart: 13,
    wingEnd: 21,
    leftLetters: ['A', 'B', 'C'],
    rightLetters: ['D', 'E', 'F'],
    firstLeftLetters: ['A', 'C'],
    firstRightLetters: ['D', 'F'],
  };
}

function classifySeatPosition(
  letter: string,
  side: 'LEFT' | 'RIGHT',
  leftLetters: string[],
  rightLetters: string[]
): 'window' | 'middle' | 'aisle' {
  const leftWin = leftLetters[0];
  const rightWin = rightLetters[rightLetters.length - 1];
  if (letter === leftWin || letter === rightWin) return 'window';
  const leftAisle = leftLetters[leftLetters.length - 1];
  const rightAisle = rightLetters[0];
  if ((side === 'LEFT' && letter === leftAisle) || (side === 'RIGHT' && letter === rightAisle)) {
    return 'aisle';
  }
  return 'middle';
}

export const SeatPickerModal: React.FC<SeatPickerModalProps> = ({
  flight,
  onConfirmSeat,
  onClose,
}) => {
  const layout = useMemo(() => getCabinLayout(flight), [flight]);
  const rows = useMemo(
    () => Array.from({ length: layout.totalRows }, (_, i) => i + 1),
    [layout.totalRows]
  );

  const leftWindowLetter = layout.leftLetters[0];
  const rightWindowLetter = layout.rightLetters[layout.rightLetters.length - 1];

  const initialSide: 'LEFT' | 'RIGHT' =
    flight.seat?.side ?? flight.aiOverview.recommendedSide ?? 'LEFT';
  const initialRow = Math.min(layout.totalRows, Math.max(1, flight.seat?.row ?? 10));
  const initialLetter =
    flight.seat?.letter?.toUpperCase() ||
    (initialSide === 'LEFT' ? leftWindowLetter : rightWindowLetter);

  const [selectedSide, setSelectedSide] = useState<'LEFT' | 'RIGHT'>(initialSide);
  const [selectedRow, setSelectedRow] = useState<number>(initialRow);
  const [selectedLetter, setSelectedLetter] = useState<string>(initialLetter);
  const [quickInput, setQuickInput] = useState<string>('');

  const leftPois = flight.pois.filter((p) => p.side === 'LEFT' || p.side === 'BOTH');
  const rightPois = flight.pois.filter((p) => p.side === 'RIGHT' || p.side === 'BOTH');

  const seatCode = `${selectedRow}${selectedLetter}`;
  const overWing = selectedRow >= layout.wingStart && selectedRow <= layout.wingEnd;
  const activeLeftLetters =
    selectedRow <= layout.firstClassEnd ? layout.firstLeftLetters : layout.leftLetters;
  const activeRightLetters =
    selectedRow <= layout.firstClassEnd ? layout.firstRightLetters : layout.rightLetters;
  const seatPosition = classifySeatPosition(
    selectedLetter,
    selectedSide,
    activeLeftLetters,
    activeRightLetters
  );
  const seatPositionLabel =
    seatPosition === 'window' ? 'Window' : seatPosition === 'middle' ? 'Middle' : 'Aisle';

  const handleQuickSeatChange = (val: string) => {
    const clean = val.toUpperCase().replace(/[^0-9A-K]/g, '').slice(0, 3);
    setQuickInput(clean);
    const m = clean.match(/^(\d{1,2})([A-K])?$/);
    if (m) {
      const r = Number(m[1]);
      if (r >= 1 && r <= layout.totalRows) {
        setSelectedRow(r);
      }
      if (m[2]) {
        const l = m[2];
        const isLeft = layout.leftLetters.includes(l) || ['A', 'B', 'C'].includes(l);
        setSelectedSide(isLeft ? 'LEFT' : 'RIGHT');
        setSelectedLetter(l);
      }
    }
  };

  const handleSelectSpecificSeat = (row: number, letter: string, side: 'LEFT' | 'RIGHT') => {
    setSelectedRow(row);
    setSelectedLetter(letter);
    setSelectedSide(side);
  };

  const handleSave = () => {
    onConfirmSeat({
      code: seatCode,
      side: selectedSide,
      row: selectedRow,
      letter: selectedLetter,
      seatPosition,
      confirmedBeforeTakeoff: true,
    });
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.2 }}
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
    >
      <motion.div
        initial={{ opacity: 0, y: 32, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 24, scale: 0.98 }}
        transition={{ type: 'spring', stiffness: 380, damping: 32, mass: 0.85 }}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg rounded-t-3xl sm:rounded-3xl bg-[#111215] border border-white/10 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
      >
        <div className="sm:hidden w-10 h-1 bg-[#3A3A3C] rounded-full mx-auto mt-3" />

        {/* Airline-Grade Header (Route Pill + Active Seat Chip) */}
        <div className="px-5 pt-4 pb-3 border-b border-white/[0.08] space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-lg font-bold text-white tracking-tight">Choose Seat</h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close seat selector"
              className="w-9 h-9 rounded-full bg-white/[0.09] hover:bg-white/[0.17] active:scale-95 flex items-center justify-center text-white transition shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="rounded-2xl bg-white/[0.05] border border-white/[0.09] px-3.5 py-2.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <span
                className={`px-2.5 py-1 rounded-xl font-mono-tabular text-xs font-bold shrink-0 ${
                  selectedSide === 'LEFT'
                    ? 'bg-[#0A84FF] text-white'
                    : 'bg-[#FF9F0A] text-black'
                }`}
              >
                {seatCode}
              </span>
              <div className="min-w-0">
                <div className="text-xs font-bold text-white truncate">
                  {flight.origin.iata} → {flight.destination.iata}
                  <span className="text-white/50 font-normal ml-1.5">
                    · {Math.floor(flight.durationMinutes / 60) > 0 ? `${Math.floor(flight.durationMinutes / 60)}h ` : ''}{flight.durationMinutes % 60}m
                  </span>
                </div>
                <div className="text-[11px] text-white/55 truncate">
                  {selectedSide === 'LEFT' ? 'Left' : 'Right'} {seatPositionLabel} · {overWing ? 'Over Wing' : 'Clear View'}
                </div>
              </div>
            </div>
            <span className="text-[10.5px] font-semibold text-white/60 font-mono-tabular shrink-0">
              {hasRealFlightNumber(flight) ? getFlightPrimaryTitle(flight) : flight.aircraftCode}
            </span>
          </div>
        </div>

        {/* Scrollable body */}
        <div className="flex-1 overflow-y-auto sheet-scroll p-5 space-y-4">
          {/* Left vs Right Side Quick Selector Cards */}
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => {
                setSelectedSide('LEFT');
                setSelectedLetter(leftWindowLetter);
              }}
              className={`text-left p-3.5 rounded-2xl border transition ${
                selectedSide === 'LEFT'
                  ? 'bg-white/[0.09] border-[#0A84FF]/60'
                  : 'bg-white/[0.04] border-white/[0.08] hover:bg-white/[0.07]'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#0A84FF]">
                  Left Window ({leftWindowLetter})
                </span>
                {flight.aiOverview.recommendedSide === 'LEFT' && (
                  <Sparkles className="w-3.5 h-3.5 text-[#30D158]" />
                )}
              </div>
              <div className="text-xl font-bold text-white mt-1 tabular-nums">
                {leftPois.length} Views
              </div>
              <p className="text-[11px] text-white/55 mt-1 line-clamp-2">
                {leftPois.map((p) => p.name).slice(0, 2).join(', ') || 'Port horizon views'}
              </p>
            </button>

            <button
              type="button"
              onClick={() => {
                setSelectedSide('RIGHT');
                setSelectedLetter(rightWindowLetter);
              }}
              className={`text-left p-3.5 rounded-2xl border transition ${
                selectedSide === 'RIGHT'
                  ? 'bg-white/[0.09] border-[#FF9F0A]/60'
                  : 'bg-white/[0.04] border-white/[0.08] hover:bg-white/[0.07]'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#FF9F0A]">
                  Right Window ({rightWindowLetter})
                </span>
                {flight.aiOverview.recommendedSide === 'RIGHT' && (
                  <Sparkles className="w-3.5 h-3.5 text-[#30D158]" />
                )}
              </div>
              <div className="text-xl font-bold text-white mt-1 tabular-nums">
                {rightPois.length} Views
              </div>
              <p className="text-[11px] text-white/55 mt-1 line-clamp-2">
                {rightPois.map((p) => p.name).slice(0, 2).join(', ') || 'Starboard horizon views'}
              </p>
            </button>
          </div>

          {/* Full Cabin Fuselage Chart (Every Row + Every Window, Middle & Aisle Seat Clickable!) */}
          <div className="rounded-2xl bg-[#090A0D] border border-white/[0.08] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2 text-xs text-white/60">
              <span className="flex items-center gap-1.5 truncate">
                <Compass className="w-3.5 h-3.5 text-[#0A84FF] shrink-0" />
                <span className="truncate">
                  {flight.aircraftType} · Rows 1–{layout.totalRows}
                </span>
              </span>
              <input
                type="text"
                value={quickInput}
                onChange={(e) => handleQuickSeatChange(e.target.value)}
                placeholder={`Type seat (e.g. 13E)`}
                className="w-36 px-2.5 py-1 rounded-lg bg-white/[0.06] border border-white/10 text-[11px] font-mono-tabular text-white placeholder:text-white/40 focus:outline-none focus:border-[#0A84FF]"
              />
            </div>

            <div className="grid grid-cols-[1fr_42px_1fr] items-center gap-2 text-[10px] font-semibold uppercase tracking-wider text-white/40 px-1.5">
              <div className="grid gap-1 text-center" style={{ gridTemplateColumns: `repeat(${layout.leftLetters.length}, minmax(0, 1fr))` }}>
                {layout.leftLetters.map((l) => (
                  <span key={l}>{l}</span>
                ))}
              </div>
              <span className="text-center">Row</span>
              <div className="grid gap-1 text-center" style={{ gridTemplateColumns: `repeat(${layout.rightLetters.length}, minmax(0, 1fr))` }}>
                {layout.rightLetters.map((l) => (
                  <span key={l}>{l}</span>
                ))}
              </div>
            </div>

            {seatPosition !== 'window' && (
              <div className="px-3 py-2 rounded-xl bg-white/[0.05] border border-white/12 text-[11px] text-white/75 leading-snug">
                <span className="font-semibold text-white">{seatPositionLabel} seat logged:</span>{' '}
                We&apos;ll save {seatCode} to your flight pass and still track sights on the {selectedSide.toLowerCase()} side.
              </div>
            )}

            {overWing && (
              <div className="px-3 py-2 rounded-xl bg-[#FF9F0A]/12 border border-[#FF9F0A]/30 text-[11px] text-[#FDE68A] leading-snug">
                <span className="font-semibold text-[#FF9F0A]">Wing &amp; engine view:</span>{' '}
                Row {selectedRow} sits over the wing. Pick rows 1–{layout.wingStart - 1} or {layout.wingEnd + 1}–{layout.totalRows} for unobstructed downward coastal &amp; skyline photos.
              </div>
            )}

            <div className="max-h-[300px] overflow-y-auto sheet-scroll pr-1 space-y-1">
              {rows.map((row) => {
                const isFirst = row <= layout.firstClassEnd;
                const isWingRow = row >= layout.wingStart && row <= layout.wingEnd;
                const isExitRow = row === layout.wingStart + 2 || row === layout.wingStart + 3;
                const rowLeftLetters = isFirst ? layout.firstLeftLetters : layout.leftLetters;
                const rowRightLetters = isFirst ? layout.firstRightLetters : layout.rightLetters;

                return (
                  <React.Fragment key={row}>
                    {row === layout.firstClassEnd + 1 && (
                      <div className="py-1.5 flex items-center gap-2 text-[10px] font-semibold uppercase tracking-wider text-white/35">
                        <div className="flex-1 h-px bg-white/10" />
                        <span>Main Cabin</span>
                        <div className="flex-1 h-px bg-white/10" />
                      </div>
                    )}
                    <div
                      className={`grid grid-cols-[1fr_42px_1fr] items-center gap-2 px-1.5 py-0.5 rounded-xl relative ${
                        isWingRow
                          ? 'bg-white/[0.03] border-x-2 border-x-white/25 border-y border-y-white/[0.04]'
                          : ''
                      }`}
                    >
                      {/* Left side seats (Window + Middle + Aisle all clickable) */}
                      <div
                        className="grid gap-1"
                        style={{ gridTemplateColumns: `repeat(${rowLeftLetters.length}, minmax(0, 1fr))` }}
                      >
                        {rowLeftLetters.map((l) => {
                          const isWindow = l === rowLeftLetters[0];
                          const isSelected = selectedRow === row && selectedLetter === l;
                          return (
                            <button
                              key={l}
                              type="button"
                              onClick={() => handleSelectSpecificSeat(row, l, 'LEFT')}
                              title={`Seat ${row}${l} (${isWindow ? 'Left Window' : l === rowLeftLetters[rowLeftLetters.length - 1] ? 'Left Aisle' : 'Left Middle'})`}
                              className={`h-9 rounded-lg font-mono-tabular text-[11px] font-semibold flex items-center justify-center gap-0.5 transition active:scale-95 ${
                                isSelected
                                  ? 'bg-[#0A84FF] text-white shadow-sm ring-1 ring-white/30'
                                  : isWindow
                                  ? isExitRow
                                    ? 'bg-[#30D158]/16 border border-[#30D158]/35 text-[#86EFAC] hover:bg-[#30D158]/24'
                                    : isFirst
                                    ? 'bg-white/[0.11] text-white hover:bg-white/[0.18]'
                                    : 'bg-white/[0.07] text-slate-100 hover:bg-white/[0.14]'
                                  : 'bg-white/[0.035] border border-white/[0.06] text-white/55 hover:bg-white/[0.1] hover:text-white'
                              }`}
                            >
                              {isWindow && <Armchair className="w-2.5 h-2.5 shrink-0 hidden sm:inline" />}
                              <span>
                                {row}
                                {l}
                              </span>
                            </button>
                          );
                        })}
                      </div>

                      {/* Center Row Number / Exit indicator */}
                      <div className="text-center font-mono-tabular text-[10.5px] leading-tight">
                        <div className="text-white/55">{isWingRow ? `${row}·W` : row}</div>
                        {isExitRow && (
                          <div className="text-[7.5px] font-bold tracking-wider text-[#30D158] uppercase">
                            EXIT
                          </div>
                        )}
                      </div>

                      {/* Right side seats (Aisle + Middle + Window all clickable) */}
                      <div
                        className="grid gap-1"
                        style={{ gridTemplateColumns: `repeat(${rowRightLetters.length}, minmax(0, 1fr))` }}
                      >
                        {rowRightLetters.map((l) => {
                          const isWindow = l === rowRightLetters[rowRightLetters.length - 1];
                          const isSelected = selectedRow === row && selectedLetter === l;
                          return (
                            <button
                              key={l}
                              type="button"
                              onClick={() => handleSelectSpecificSeat(row, l, 'RIGHT')}
                              title={`Seat ${row}${l} (${isWindow ? 'Right Window' : l === rowRightLetters[0] ? 'Right Aisle' : 'Right Middle'})`}
                              className={`h-9 rounded-lg font-mono-tabular text-[11px] font-semibold flex items-center justify-center gap-0.5 transition active:scale-95 ${
                                isSelected
                                  ? 'bg-[#FF9F0A] text-black shadow-sm ring-1 ring-white/30'
                                  : isWindow
                                  ? isExitRow
                                    ? 'bg-[#30D158]/16 border border-[#30D158]/35 text-[#86EFAC] hover:bg-[#30D158]/24'
                                    : isFirst
                                    ? 'bg-white/[0.11] text-white hover:bg-white/[0.18]'
                                    : 'bg-white/[0.07] text-slate-100 hover:bg-white/[0.14]'
                                  : 'bg-white/[0.035] border border-white/[0.06] text-white/55 hover:bg-white/[0.1] hover:text-white'
                              }`}
                            >
                              <span>
                                {row}
                                {l}
                              </span>
                              {isWindow && <Armchair className="w-2.5 h-2.5 shrink-0 hidden sm:inline" />}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </React.Fragment>
                );
              })}
            </div>
          </div>
        </div>

        {/* Sticky Confirm CTA */}
        <div className="p-4 border-t border-white/[0.08] bg-[#111215] pb-safe">
          <button
            type="button"
            onClick={handleSave}
            className="w-full min-h-[48px] rounded-2xl bg-[#0A84FF] hover:bg-[#3399FF] active:scale-[0.99] text-white font-semibold text-sm flex items-center justify-center gap-2 transition"
          >
            <Check className="w-4 h-4 stroke-[2.5]" />
            <span>
              Confirm Seat {seatCode} ({selectedSide === 'LEFT' ? 'Left' : 'Right'} {seatPositionLabel})
            </span>
          </button>
        </div>
      </motion.div>
    </motion.div>
  );
};
