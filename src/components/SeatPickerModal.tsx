import React, { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { X, Armchair, Sparkles, Check, Compass, ExternalLink } from 'lucide-react';
import type { CabinSeatPosition, FlightRecord, SeatAssignment } from '../types/flight';
import { getAirlineSeatMapUrls, hasKnownAircraft } from '../utils/flightDisplay';

interface SeatPickerModalProps {
  flight: FlightRecord;
  onConfirmSeat: (seat: SeatAssignment) => void;
  onClose: () => void;
}

interface CabinLayout {
  configLabel: string;
  totalRows: number;
  firstClassEnd: number;
  wingStart: number;
  wingEnd: number;
  /** Seat letters grouped into cabin sections: 2 groups (single-aisle) or 3 groups (twin-aisle widebody!) */
  sections: string[][];
  firstSections: string[][];
}

/**
 * Accurate airline & aircraft-family cabin layouts:
 * - Airbus A330 (e.g. Delta DL 650): 2-4-2 -> A B | C D F G | H J (30C = Center Left Aisle!)
 * - Boeing 787 / Airbus A350: 3-3-3 -> A B C | D E G | H J K
 * - Boeing 777: 3-4-3 -> A B C | D E F G | H J K
 * - Airbus A220 / B717: 2-3 -> A B | C D E
 * - Regional CRJ / E175 / Dash 8: 2-2 -> A B | C D
 * - Standard Narrowbody (B737 / A320 / A321): 3-3 -> A B C | D E F
 */
function getCabinLayout(flight: FlightRecord): CabinLayout {
  const code = `${flight.aircraftCode || ''} ${flight.aircraftType || ''}`.toUpperCase();
  const airline = (flight.airlineCode || '').toUpperCase();

  if (/767|B76/.test(code)) {
    return {
      configLabel: '2-3-2 Widebody',
      totalRows: 42,
      firstClassEnd: 8,
      wingStart: 16,
      wingEnd: 27,
      sections: [
        ['A', 'B'],
        ['C', 'D', 'E'],
        ['F', 'G'],
      ],
      firstSections: [['A'], ['B', 'C'], ['D']],
    };
  }
  if (/A33|330/.test(code)) {
    const isDeltaA330 = airline === 'DL' || /A33/.test(code);
    return {
      configLabel: isDeltaA330 ? '2-4-2 Widebody' : '2-3-2 Widebody',
      totalRows: 44,
      firstClassEnd: 8,
      wingStart: 16,
      wingEnd: 27,
      sections: isDeltaA330
        ? [
            ['A', 'B'],
            ['C', 'D', 'F', 'G'],
            ['H', 'J'],
          ]
        : [
            ['A', 'B'],
            ['C', 'D', 'E'],
            ['F', 'G'],
          ],
      firstSections: [['A'], ['B', 'C'], ['D']],
    };
  }
  if (/777|B77/.test(code)) {
    return {
      configLabel: '3-4-3 Widebody',
      totalRows: 45,
      firstClassEnd: 8,
      wingStart: 18,
      wingEnd: 29,
      sections: [
        ['A', 'B', 'C'],
        ['D', 'E', 'F', 'G'],
        ['H', 'J', 'K'],
      ],
      firstSections: [['A'], ['D', 'G'], ['K']],
    };
  }
  if (/787|B78|350|A35|WIDEBODY/.test(code)) {
    return {
      configLabel: '3-3-3 Widebody',
      totalRows: 42,
      firstClassEnd: 8,
      wingStart: 16,
      wingEnd: 26,
      sections: [
        ['A', 'B', 'C'],
        ['D', 'E', 'G'],
        ['H', 'J', 'K'],
      ],
      firstSections: [['A'], ['D', 'G'], ['K']],
    };
  }
  if (/A22|220|717|B71/.test(code)) {
    return {
      configLabel: '2-3 Narrowbody',
      totalRows: 28,
      firstClassEnd: 3,
      wingStart: 11,
      wingEnd: 18,
      sections: [
        ['A', 'B'],
        ['C', 'D', 'E'],
      ],
      firstSections: [
        ['A', 'B'],
        ['C', 'D'],
      ],
    };
  }
  if (/CRJ|E17|E75|E19|ERJ|DASH|DHC|REGIONAL/.test(code)) {
    return {
      configLabel: '2-2 Regional',
      totalRows: 20,
      firstClassEnd: 3,
      wingStart: 8,
      wingEnd: 13,
      sections: [
        ['A', 'B'],
        ['C', 'D'],
      ],
      firstSections: [
        ['A'],
        ['C', 'D'],
      ],
    };
  }
  return {
    configLabel: '3-3 Narrowbody',
    totalRows: 32,
    firstClassEnd: 4,
    wingStart: 13,
    wingEnd: 21,
    sections: [
      ['A', 'B', 'C'],
      ['D', 'E', 'F'],
    ],
    firstSections: [
      ['A', 'C'],
      ['D', 'F'],
    ],
  };
}

interface SeatMeta {
  side: 'LEFT' | 'RIGHT';
  position: CabinSeatPosition;
  label: string;
  isWindow: boolean;
}

/**
 * Classifies any seat letter into one of all 9 true aircraft cabin positions:
 * Left Window, Left Middle, Left Aisle, Center Left Aisle, Center Middle,
 * Center Right Aisle, Right Aisle, Right Middle, Right Window.
 */
function resolveSeatMeta(letter: string, sections: string[][]): SeatMeta {
  const L = letter.toUpperCase();
  const isWidebody = sections.length === 3;

  if (!isWidebody) {
    const leftSec = sections[0] ?? ['A', 'B', 'C'];
    const rightSec = sections[1] ?? ['D', 'E', 'F'];
    const lIdx = leftSec.indexOf(L);
    if (lIdx !== -1) {
      if (lIdx === 0) return { side: 'LEFT', position: 'left-window', label: 'Left Window', isWindow: true };
      if (lIdx === leftSec.length - 1) return { side: 'LEFT', position: 'left-aisle', label: 'Left Aisle', isWindow: false };
      return { side: 'LEFT', position: 'left-middle', label: 'Left Middle', isWindow: false };
    }
    const rIdx = rightSec.indexOf(L);
    if (rIdx !== -1) {
      if (rIdx === rightSec.length - 1) return { side: 'RIGHT', position: 'right-window', label: 'Right Window', isWindow: true };
      if (rIdx === 0) return { side: 'RIGHT', position: 'right-aisle', label: 'Right Aisle', isWindow: false };
      return { side: 'RIGHT', position: 'right-middle', label: 'Right Middle', isWindow: false };
    }
    return { side: 'LEFT', position: 'left-window', label: 'Left Window', isWindow: true };
  }

  // Twin-aisle Widebody (3 sections: Left | Center | Right)
  const [leftSec, centerSec, rightSec] = sections;
  const lIdx = leftSec.indexOf(L);
  if (lIdx !== -1) {
    if (lIdx === 0) return { side: 'LEFT', position: 'left-window', label: 'Left Window', isWindow: true };
    if (lIdx === leftSec.length - 1) return { side: 'LEFT', position: 'left-aisle', label: 'Left Aisle', isWindow: false };
    return { side: 'LEFT', position: 'left-middle', label: 'Left Middle', isWindow: false };
  }

  const cIdx = centerSec.indexOf(L);
  if (cIdx !== -1) {
    const midPoint = (centerSec.length - 1) / 2;
    const nearerSide: 'LEFT' | 'RIGHT' = cIdx <= midPoint ? 'LEFT' : 'RIGHT';
    if (cIdx === 0) {
      return { side: 'LEFT', position: 'center-left-aisle', label: 'Middle Left Aisle', isWindow: false };
    }
    if (cIdx === centerSec.length - 1) {
      return { side: 'RIGHT', position: 'center-right-aisle', label: 'Middle Right Aisle', isWindow: false };
    }
    return { side: nearerSide, position: 'center-middle', label: 'Middle Center', isWindow: false };
  }

  const rIdx = rightSec.indexOf(L);
  if (rIdx !== -1) {
    if (rIdx === rightSec.length - 1) return { side: 'RIGHT', position: 'right-window', label: 'Right Window', isWindow: true };
    if (rIdx === 0) return { side: 'RIGHT', position: 'right-aisle', label: 'Right Aisle', isWindow: false };
    return { side: 'RIGHT', position: 'right-middle', label: 'Right Middle', isWindow: false };
  }

  return { side: 'RIGHT', position: 'right-window', label: 'Right Window', isWindow: true };
}

export const SeatPickerModal: React.FC<SeatPickerModalProps> = ({
  flight,
  onConfirmSeat,
  onClose,
}) => {
  const layout = useMemo(() => getCabinLayout(flight), [flight]);
  const aircraftKnown = hasKnownAircraft(flight);
  const rows = useMemo(
    () => Array.from({ length: layout.totalRows }, (_, i) => i + 1),
    [layout.totalRows]
  );

  const leftWindowLetter = layout.sections[0][0];
  const rightSection = layout.sections[layout.sections.length - 1];
  const rightWindowLetter = rightSection[rightSection.length - 1];

  const initialRow = Math.min(layout.totalRows, Math.max(1, flight.seat?.row ?? 10));
  const initialLetter =
    flight.seat?.letter?.toUpperCase() ||
    ((flight.seat?.side ?? flight.aiOverview.recommendedSide) === 'LEFT'
      ? leftWindowLetter
      : rightWindowLetter);

  const [selectedRow, setSelectedRow] = useState<number>(initialRow);
  const [selectedLetter, setSelectedLetter] = useState<string>(initialLetter);
  const [quickInput, setQuickInput] = useState<string>('');

  const leftPois = flight.pois.filter((p) => p.side === 'LEFT' || p.side === 'BOTH');
  const rightPois = flight.pois.filter((p) => p.side === 'RIGHT' || p.side === 'BOTH');

  const activeSections =
    selectedRow <= layout.firstClassEnd ? layout.firstSections : layout.sections;
  const seatMeta = resolveSeatMeta(selectedLetter, activeSections);
  const selectedSide = seatMeta.side;
  const seatCode = `${selectedRow}${selectedLetter}`;
  const overWing = selectedRow >= layout.wingStart && selectedRow <= layout.wingEnd;
  const isWidebody = layout.sections.length === 3;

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
        setSelectedLetter(m[2]);
      }
    }
  };

  const handleSave = () => {
    onConfirmSeat({
      code: seatCode,
      side: selectedSide,
      row: selectedRow,
      letter: selectedLetter,
      seatPosition: seatMeta.position,
      seatPositionLabel: seatMeta.label,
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
        className="w-full max-w-xl rounded-t-3xl sm:rounded-3xl bg-[#111215] border border-white/10 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
      >
        <div className="sm:hidden w-10 h-1 bg-[#3A3A3C] rounded-full mx-auto mt-3" />

        {/* Minimal Airline-Grade Header */}
        <div className="px-5 pt-4 pb-3 border-b border-white/[0.08] flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-lg font-bold text-white tracking-tight leading-tight">Choose Seat</h2>
            <p className="text-[11.5px] text-white/55 mt-0.5 truncate">
              {flight.origin.iata} → {flight.destination.iata} ·{' '}
              {aircraftKnown ? layout.configLabel : `Generic ${layout.configLabel} (verify exact map)`}{' '}
              · {overWing ? 'Over Wing' : 'Clear View'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close seat selector"
            className="w-9 h-9 rounded-full bg-white/[0.09] hover:bg-white/[0.17] active:scale-95 flex items-center justify-center text-white transition shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto sheet-scroll p-5 space-y-4">
          {/* Quick Left vs Right Window Selector Cards */}
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => setSelectedLetter(leftWindowLetter)}
              className={`text-left p-3.5 rounded-2xl border transition ${
                selectedSide === 'LEFT' && seatMeta.isWindow
                  ? 'bg-white/[0.09] border-[#38BDF8]/65'
                  : 'bg-white/[0.04] border-white/[0.08] hover:bg-white/[0.07]'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#38BDF8]">
                  Left Window ({leftWindowLetter})
                </span>
                {flight.aiOverview.recommendedSide === 'LEFT' && (
                  <Sparkles className="w-3.5 h-3.5 text-[#30D158]" />
                )}
              </div>
              <div className="text-xl font-bold text-white mt-1 tabular-nums">
                {leftPois.length} Views
              </div>
            </button>

            <button
              type="button"
              onClick={() => setSelectedLetter(rightWindowLetter)}
              className={`text-left p-3.5 rounded-2xl border transition ${
                selectedSide === 'RIGHT' && seatMeta.isWindow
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
            </button>
          </div>

          {/* Full Aircraft Cabin Fuselage Chart (Supports 2-2, 2-3, 3-3, 2-4-2 A330, 3-3-3 787/A350, 3-4-3 777!) */}
          <div className="rounded-2xl bg-[#090A0D] border border-white/[0.08] p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2 text-xs text-white/60">
              <span className="flex items-center gap-1.5 truncate">
                <Compass className="w-3.5 h-3.5 text-[#38BDF8] shrink-0" />
                <span className="truncate">
                  {flight.aircraftType} ({layout.configLabel})
                </span>
              </span>
              <input
                type="text"
                value={quickInput}
                onChange={(e) => handleQuickSeatChange(e.target.value)}
                placeholder="Type seat (e.g. 30C)"
                className="w-36 px-2.5 py-1 rounded-lg bg-white/[0.06] border border-white/10 text-[11px] font-mono-tabular text-white placeholder:text-white/40 focus:outline-none focus:border-[#0A84FF]"
              />
            </div>

            {/* Column Letters Header with Minimal Aisle Divider(s) */}
            <div className="flex items-center gap-1.5 px-1 text-[10px] font-semibold uppercase tracking-wider text-white/40">
              <span className="w-7 text-center shrink-0">Row</span>
              <div className="flex-1 flex items-center gap-1.5">
                {layout.sections.map((sec, secIdx) => (
                  <React.Fragment key={secIdx}>
                    {secIdx > 0 && (
                      <span
                        aria-hidden="true"
                        className="w-2.5 flex items-center justify-center shrink-0 text-[8px] text-white/25 select-none"
                        title="Aisle"
                      >
                        │
                      </span>
                    )}
                    <div
                      className="grid gap-1"
                      style={{
                        flex: sec.length,
                        gridTemplateColumns: `repeat(${sec.length}, minmax(0, 1fr))`,
                      }}
                    >
                      {sec.map((l) => (
                        <span key={l} className="text-center">
                          {l}
                        </span>
                      ))}
                    </div>
                  </React.Fragment>
                ))}
              </div>
            </div>

            {!seatMeta.isWindow && (
              <div className="px-3 py-2 rounded-xl bg-white/[0.05] border border-white/12 text-[11px] text-white/75 leading-snug">
                <span className="font-semibold text-white">{seatMeta.label} logged:</span>{' '}
                Saved as {seatCode} on this {layout.configLabel.toLowerCase()} cabin — we&apos;ll track sights on your nearer ({selectedSide.toLowerCase()}) side.
              </div>
            )}

            {overWing && (
              <div className="px-3 py-2 rounded-xl bg-[#FF9F0A]/12 border border-[#FF9F0A]/30 text-[11px] text-[#FDE68A] leading-snug">
                <span className="font-semibold text-[#FF9F0A]">Wing &amp; engine row:</span>{' '}
                Row {selectedRow} sits over the wing. Rows 1–{layout.wingStart - 1} or {layout.wingEnd + 1}–{layout.totalRows} have unobstructed views.
              </div>
            )}

            <div className="max-h-[300px] overflow-y-auto sheet-scroll pr-1 space-y-1">
              {rows.map((row) => {
                const isFirst = row <= layout.firstClassEnd;
                const isWingRow = row >= layout.wingStart && row <= layout.wingEnd;
                const isExitRow = row === layout.wingStart + 2 || row === layout.wingStart + 3;
                const rowSections = isFirst ? layout.firstSections : layout.sections;

                return (
                  <React.Fragment key={row}>
                    {row === layout.firstClassEnd + 1 && (
                      <div className="py-1.5 flex items-center gap-2 text-[10px] font-semibold uppercase tracking-wider text-white/35">
                        <div className="flex-1 h-px bg-white/10" />
                        <span>Main Cabin ({layout.configLabel})</span>
                        <div className="flex-1 h-px bg-white/10" />
                      </div>
                    )}
                    <div
                      className={`flex items-center gap-1.5 px-1 py-0.5 rounded-xl ${
                        isWingRow
                          ? 'bg-white/[0.03] border-x-2 border-x-white/25 border-y border-y-white/[0.04]'
                          : ''
                      }`}
                    >
                      <div className="w-7 text-center font-mono-tabular text-[10px] leading-tight shrink-0">
                        <div className="text-white/50">{row}</div>
                        {isExitRow && (
                          <div className="text-[7px] font-bold text-[#30D158] uppercase">EXT</div>
                        )}
                      </div>

                      <div className="flex-1 flex items-center gap-1.5">
                        {rowSections.map((sec, secIdx) => (
                          <React.Fragment key={secIdx}>
                            {secIdx > 0 && (
                              <div
                                aria-hidden="true"
                                className="w-2.5 self-stretch flex items-center justify-center shrink-0"
                              >
                                <span className="w-px h-full bg-white/[0.14] rounded-full" />
                              </div>
                            )}
                            <div
                              className="grid gap-1"
                              style={{
                                flex: sec.length,
                                gridTemplateColumns: `repeat(${sec.length}, minmax(0, 1fr))`,
                              }}
                            >
                              {sec.map((l) => {
                                const meta = resolveSeatMeta(l, rowSections);
                                const isSelected = selectedRow === row && selectedLetter === l;
                                return (
                                  <button
                                    key={l}
                                    type="button"
                                    onClick={() => {
                                      setSelectedRow(row);
                                      setSelectedLetter(l);
                                    }}
                                    title={`Seat ${row}${l} · ${meta.label}`}
                                    className={`h-8 rounded-lg font-mono-tabular ${
                                      isWidebody ? 'text-[10px]' : 'text-[11px]'
                                    } font-semibold flex items-center justify-center gap-0.5 transition active:scale-95 ${
                                      isSelected
                                        ? meta.side === 'LEFT'
                                          ? 'bg-[#38BDF8] text-black shadow-sm ring-1 ring-white/30'
                                          : 'bg-[#FF9F0A] text-black shadow-sm ring-1 ring-white/30'
                                        : meta.isWindow
                                        ? isExitRow
                                          ? 'bg-[#30D158]/16 border border-[#30D158]/35 text-[#86EFAC] hover:bg-[#30D158]/24'
                                          : isFirst
                                          ? 'bg-white/[0.11] text-white hover:bg-white/[0.18]'
                                          : 'bg-white/[0.08] text-slate-100 hover:bg-white/[0.15]'
                                        : 'bg-white/[0.035] border border-white/[0.06] text-white/55 hover:bg-white/[0.1] hover:text-white'
                                    }`}
                                  >
                                    {meta.isWindow && !isWidebody && (
                                      <Armchair className="w-2.5 h-2.5 shrink-0 hidden sm:inline" />
                                    )}
                                    <span>
                                      {row}
                                      {l}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          </React.Fragment>
                        ))}
                      </div>
                    </div>
                  </React.Fragment>
                );
              })}
            </div>
          </div>
        </div>

        {/* Sticky Confirm CTA + Airline-Specific Exact Window Alignment Links (aeroLOPA & SeatMaps) */}
        <div className="p-4 border-t border-white/[0.08] bg-[#111215] pb-safe space-y-2.5">
          {(() => {
            const { seatMapsUrl, aeroLopaUrl } = getAirlineSeatMapUrls(flight.airlineCode);
            return (
              <div className="flex items-center justify-center gap-3 text-[11px] text-white/55">
                <span>Exact window alignment:</span>
                <a
                  href={aeroLopaUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[#38BDF8] hover:text-white font-semibold transition"
                >
                  <span>aeroLOPA</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
                <span className="text-white/25">·</span>
                <a
                  href={seatMapsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[#38BDF8] hover:text-white font-semibold transition"
                >
                  <span>SeatMaps</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            );
          })()}
          <button
            type="button"
            onClick={handleSave}
            className="w-full min-h-[46px] rounded-full bg-white hover:bg-white/90 active:scale-[0.99] text-black font-bold text-sm flex items-center justify-center gap-2 transition"
          >
            <Check className="w-4 h-4 stroke-[2.5]" />
            <span>
              Confirm Seat {seatCode} · {seatMeta.label}
            </span>
          </button>
        </div>
      </motion.div>
    </motion.div>
  );
};
