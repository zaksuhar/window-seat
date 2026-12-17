import React, { useState } from 'react';
import { motion } from 'motion/react';
import { X, Armchair, Sparkles, Check, Compass } from 'lucide-react';
import type { FlightRecord, SeatAssignment } from '../types/flight';
import { getFlightPrimaryTitle, hasRealFlightNumber } from '../utils/flightDisplay';

interface SeatPickerModalProps {
  flight: FlightRecord;
  onConfirmSeat: (seat: SeatAssignment) => void;
  onClose: () => void;
}

const CABIN_ROWS = [8, 10, 12, 14, 16, 18, 21, 24, 27];

export const SeatPickerModal: React.FC<SeatPickerModalProps> = ({
  flight,
  onConfirmSeat,
  onClose,
}) => {
  const initialSide: 'LEFT' | 'RIGHT' =
    flight.seat?.side ?? flight.aiOverview.recommendedSide ?? 'LEFT';
  const initialRow = flight.seat?.row ?? 14;

  const [selectedSide, setSelectedSide] = useState<'LEFT' | 'RIGHT'>(initialSide);
  const [selectedRow, setSelectedRow] = useState<number>(initialRow);

  const leftPois = flight.pois.filter((p) => p.side === 'LEFT' || p.side === 'BOTH');
  const rightPois = flight.pois.filter((p) => p.side === 'RIGHT' || p.side === 'BOTH');

  const letter = selectedSide === 'LEFT' ? 'A' : 'F';
  const seatCode = `${selectedRow}${letter}`;
  const overWing = selectedRow >= 14 && selectedRow <= 21;

  const handleSave = () => {
    onConfirmSeat({
      code: seatCode,
      side: selectedSide,
      row: selectedRow,
      letter,
      confirmedBeforeTakeoff: true,
    });
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.22 }}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
    >
      <motion.div
        initial={{ opacity: 0, y: 36, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 28, scale: 0.98 }}
        transition={{ type: 'spring', stiffness: 380, damping: 32, mass: 0.85 }}
        className="w-full max-w-lg rounded-t-3xl sm:rounded-3xl bg-[#141416] border border-white/10 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
      >
        <div className="sm:hidden w-10 h-1 bg-[#3A3A3C] rounded-full mx-auto mt-3" />

        {/* Header */}
        <div className="flex items-center justify-between px-5 pt-4 pb-3 border-b border-white/[0.08]">
          <div>
            <p className="text-xs font-medium text-[#8E8E93]">
              {hasRealFlightNumber(flight)
                ? `${getFlightPrimaryTitle(flight)} · ${flight.origin.iata} → ${flight.destination.iata}`
                : `${flight.origin.city} → ${flight.destination.city} (${flight.origin.iata} → ${flight.destination.iata})`}
            </p>
            <h2 className="text-lg font-bold text-white mt-0.5">
              Choose Window Seat
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close seat selector"
            className="min-w-[44px] min-h-[44px] rounded-full bg-[#2C2C2E] hover:bg-[#3A3A3C] flex items-center justify-center text-white transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable body */}
        <div className="flex-1 overflow-y-auto sheet-scroll p-5 space-y-4">
          {/* Neutral Left vs Right Side Selector Cards */}
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => setSelectedSide('LEFT')}
              className={`text-left p-3.5 rounded-2xl border transition min-h-[44px] ${
                selectedSide === 'LEFT'
                  ? 'bg-[#242426] border-white/30'
                  : 'bg-[#1C1C1E] border-white/[0.08] hover:bg-[#242426]'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#0A84FF]">Left Window (A)</span>
                {flight.aiOverview.recommendedSide === 'LEFT' && (
                  <Sparkles className="w-3.5 h-3.5 text-[#30D158]" />
                )}
              </div>
              <div className="text-xl font-bold text-white mt-1 tabular-nums">
                {leftPois.length} Views
              </div>
              <p className="text-[11px] text-[#8E8E93] mt-1 line-clamp-2">
                {leftPois.map((p) => p.name).slice(0, 2).join(', ') || 'Port horizon views'}
              </p>
            </button>

            <button
              type="button"
              onClick={() => setSelectedSide('RIGHT')}
              className={`text-left p-3.5 rounded-2xl border transition min-h-[44px] ${
                selectedSide === 'RIGHT'
                  ? 'bg-[#242426] border-white/30'
                  : 'bg-[#1C1C1E] border-white/[0.08] hover:bg-[#242426]'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#FF9F0A]">Right Window (F)</span>
                {flight.aiOverview.recommendedSide === 'RIGHT' && (
                  <Sparkles className="w-3.5 h-3.5 text-[#30D158]" />
                )}
              </div>
              <div className="text-xl font-bold text-white mt-1 tabular-nums">
                {rightPois.length} Views
              </div>
              <p className="text-[11px] text-[#8E8E93] mt-1 line-clamp-2">
                {rightPois.map((p) => p.name).slice(0, 2).join(', ') || 'Starboard horizon views'}
              </p>
            </button>
          </div>

          {/* Seat Recommendation Note */}
          <div className="p-3.5 rounded-2xl bg-[#1C1C1E] border border-white/[0.08] text-xs text-slate-300 leading-relaxed">
            <span className="font-semibold text-white">
              Recommendation ({flight.aiOverview.recommendedSide === 'LEFT' ? 'Left Window' : 'Right Window'}):{' '}
            </span>
            {flight.aiOverview.recommendationReason}
          </div>

          {/* Fuselage Seat Row Selector (44px iOS Touch Targets) */}
          <div className="rounded-2xl bg-[#0B0B0D] border border-white/[0.08] p-4">
            <div className="flex items-center justify-between text-xs text-[#8E8E93] mb-3">
              <span className="flex items-center gap-1.5">
                <Compass className="w-3.5 h-3.5 text-[#0A84FF]" />
                Nose Up · {flight.aircraftType}
              </span>
              <span className="font-mono-tabular text-slate-300">
                {overWing ? 'Over wing' : 'Clear view'}
              </span>
            </div>

            <div className="space-y-1.5">
              {CABIN_ROWS.map((row) => {
                const isWingRow = row >= 14 && row <= 21;
                const isLeftSelected = selectedSide === 'LEFT' && selectedRow === row;
                const isRightSelected = selectedSide === 'RIGHT' && selectedRow === row;

                return (
                  <div
                    key={row}
                    className={`grid grid-cols-[1fr_44px_1fr] items-center gap-2 px-1 py-0.5 rounded-xl ${
                      isWingRow ? 'bg-white/[0.02]' : ''
                    }`}
                  >
                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedSide('LEFT');
                          setSelectedRow(row);
                        }}
                        className={`min-h-[44px] flex-1 max-w-[96px] rounded-xl font-mono-tabular text-xs font-semibold flex items-center justify-center gap-1 transition ${
                          isLeftSelected
                            ? 'bg-[#0A84FF] text-white'
                            : 'bg-[#1C1C1E] text-slate-200 hover:bg-[#2C2C2E]'
                        }`}
                      >
                        <Armchair className="w-3.5 h-3.5" />
                        <span>{row}A</span>
                      </button>
                      <div className="w-7 h-9 rounded-lg bg-[#1C1C1E] border border-white/[0.05] hidden xs:block" />
                    </div>

                    <div className="text-center font-mono-tabular text-[11px] text-[#8E8E93]">
                      {isWingRow ? `${row}·W` : row}
                    </div>

                    <div className="flex items-center justify-start gap-1.5">
                      <div className="w-7 h-9 rounded-lg bg-[#1C1C1E] border border-white/[0.05] hidden xs:block" />
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedSide('RIGHT');
                          setSelectedRow(row);
                        }}
                        className={`min-h-[44px] flex-1 max-w-[96px] rounded-xl font-mono-tabular text-xs font-semibold flex items-center justify-center gap-1 transition ${
                          isRightSelected
                            ? 'bg-[#0A84FF] text-white'
                            : 'bg-[#1C1C1E] text-slate-200 hover:bg-[#2C2C2E]'
                        }`}
                      >
                        <span>{row}F</span>
                        <Armchair className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Sticky iOS Confirm CTA */}
        <div className="p-4 border-t border-white/[0.08] bg-[#141416] pb-safe">
          <button
            type="button"
            onClick={handleSave}
            className="w-full min-h-[50px] rounded-2xl bg-[#0A84FF] hover:bg-[#3399FF] active:scale-[0.99] text-white font-semibold text-sm flex items-center justify-center gap-2 transition"
          >
            <Check className="w-4 h-4 stroke-[2.5]" />
            <span>
              Confirm Seat {seatCode} ({selectedSide === 'LEFT' ? 'Left Window' : 'Right Window'})
            </span>
          </button>
        </div>
      </motion.div>
    </motion.div>
  );
};
