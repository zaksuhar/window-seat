import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { X, Armchair, Sparkles, Check, Compass, ExternalLink, Calendar, Plane } from 'lucide-react';
import type { CabinSeatPosition, FlightRecord, SeatAssignment } from '../types/flight';
import { getAirlineSeatMapUrls, hasKnownAircraft, hasRealFlightNumber } from '../utils/flightDisplay';
import {
  resolveFlightsForAirportPair,
  type RoutePairFlightOption,
} from '../utils/flightNumberResolver';
import { formatLocalDateISO } from '../utils/flightTime';
import {
  CABIN_FAMILIES,
  CABIN_FAMILY_BY_ID,
  classifySeatInSections,
  inferCabinFamilyId,
  type CabinFamilyId,
  type CabinFamilySpec,
} from '../data/aircraftFamilies';

export interface SeatSyncUpdate {
  date: string;
  time?: string;
  flightNumber?: string;
  airlineCode?: string;
  airlineName?: string;
  aircraftType?: string;
  aircraftCode?: string;
}

interface SeatPickerModalProps {
  flight: FlightRecord;
  initialFocusSync?: boolean;
  onConfirmSeat: (seat: SeatAssignment, syncUpdate?: SeatSyncUpdate) => void;
  onClose: () => void;
}

const resolveSeatMeta = classifySeatInSections;

export const SeatPickerModal: React.FC<SeatPickerModalProps> = ({
  flight,
  initialFocusSync = false,
  onConfirmSeat,
  onClose,
}) => {
  const syncSectionRef = useRef<HTMLDivElement | null>(null);
  const todayIso = useMemo(() => formatLocalDateISO(new Date()), []);
  const tomorrowIso = useMemo(
    () => formatLocalDateISO(new Date(Date.now() + 86_400_000)),
    []
  );
  const initialDateIso = useMemo(() => {
    const m = (flight.departureTimeISO || '').match(/^(\d{4}-\d{2}-\d{2})/);
    return m ? m[1] : todayIso;
  }, [flight.departureTimeISO, todayIso]);
  const initialTimeHm = useMemo(() => {
    const m = (flight.departureTimeISO || '').match(/T(\d{2}:\d{2})/);
    return m ? m[1] : '09:00';
  }, [flight.departureTimeISO]);

  const [syncDate, setSyncDate] = useState<string>(initialDateIso);
  const [syncTime, setSyncTime] = useState<string>(initialTimeHm);
  const [syncFlightNumber, setSyncFlightNumber] = useState<string>(
    hasRealFlightNumber(flight) ? flight.flightNumber || '' : ''
  );
  const [pickedOptionMeta, setPickedOptionMeta] = useState<{
    airlineCode?: string;
    airlineName?: string;
    aircraftType?: string;
    aircraftCode?: string;
  }>({});
  const [pairFlights, setPairFlights] = useState<RoutePairFlightOption[]>([]);

  useEffect(() => {
    let cancelled = false;
    resolveFlightsForAirportPair(flight.origin.iata, flight.destination.iata)
      .then((opts) => {
        if (!cancelled) setPairFlights(opts.slice(0, 6));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [flight.origin.iata, flight.destination.iata]);

  useEffect(() => {
    if (initialFocusSync && syncSectionRef.current) {
      window.setTimeout(() => {
        syncSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 120);
    }
  }, [initialFocusSync]);

  const aircraftKnown = hasKnownAircraft(flight) || Boolean(pickedOptionMeta.aircraftCode || pickedOptionMeta.aircraftType);
  const detectedFamilyId = useMemo<CabinFamilyId>(
    () =>
      inferCabinFamilyId(
        pickedOptionMeta.aircraftCode || flight.aircraftCode,
        pickedOptionMeta.aircraftType || flight.aircraftType
      ) ?? 'narrowbody-3-3',
    [flight.aircraftCode, flight.aircraftType, pickedOptionMeta.aircraftCode, pickedOptionMeta.aircraftType]
  );
  const [selectedFamilyId, setSelectedFamilyId] = useState<CabinFamilyId>(detectedFamilyId);
  const layout: CabinFamilySpec = CABIN_FAMILY_BY_ID[selectedFamilyId];
  const rows = useMemo(
    () => Array.from({ length: layout.totalRows }, (_, i) => i + 1),
    [layout.totalRows]
  );

  const leftWindowLetter = layout.leftWindow;
  const rightWindowLetter = layout.rightWindow;

  const initialRow = Math.min(layout.totalRows, Math.max(1, flight.seat?.row ?? 10));
  const initialLetter =
    flight.seat?.letter?.toUpperCase() ||
    ((flight.seat?.side ?? flight.aiOverview.recommendedSide) === 'LEFT'
      ? leftWindowLetter
      : rightWindowLetter);

  const [selectedRow, setSelectedRow] = useState<number>(initialRow);
  const [selectedLetter, setSelectedLetter] = useState<string>(initialLetter);
  const [quickInput, setQuickInput] = useState<string>('');

  const handleSelectFamily = (nextId: CabinFamilyId) => {
    const nextSpec = CABIN_FAMILY_BY_ID[nextId];
    setSelectedFamilyId(nextId);
    setSelectedRow((r) => Math.min(nextSpec.totalRows, Math.max(1, r)));
    const allLetters = nextSpec.sections.flat();
    if (!allLetters.includes(selectedLetter)) {
      setSelectedLetter(selectedSide === 'LEFT' ? nextSpec.leftWindow : nextSpec.rightWindow);
    }
  };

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

  const handlePickPairFlight = (opt: RoutePairFlightOption) => {
    setSyncFlightNumber(opt.flightNumber);
    if (opt.usualDepLocal) {
      setSyncTime(opt.usualDepLocal);
    }
    setPickedOptionMeta({
      airlineCode: opt.airlineCode,
      airlineName: opt.airlineName,
      aircraftType: opt.aircraftType,
      aircraftCode: opt.aircraftCode,
    });
    const nextFam = inferCabinFamilyId(opt.aircraftCode, opt.aircraftType);
    if (nextFam) {
      handleSelectFamily(nextFam);
    }
  };

  const handleSave = () => {
    const cleanFn = syncFlightNumber.trim().toUpperCase();
    onConfirmSeat(
      {
        code: seatCode,
        side: selectedSide,
        row: selectedRow,
        letter: selectedLetter,
        seatPosition: seatMeta.position,
        seatPositionLabel: seatMeta.label,
        confirmedBeforeTakeoff: true,
      },
      {
        date: syncDate || todayIso,
        time: syncTime || undefined,
        flightNumber: cleanFn || undefined,
        airlineCode: pickedOptionMeta.airlineCode,
        airlineName: pickedOptionMeta.airlineName,
        aircraftType: pickedOptionMeta.aircraftType,
        aircraftCode: pickedOptionMeta.aircraftCode,
      }
    );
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
        <div className="flex-1 min-h-0 overflow-y-auto sheet-scroll p-5 space-y-4">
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

          {/* Aircraft Family Switcher + Generic Cabin Diagram (Original Generic Diagrams — Never Copied) */}
          <div className="rounded-2xl bg-[#090A0D] border border-white/[0.08] p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2 text-xs text-white/60">
              <span className="flex items-center gap-1.5 min-w-0">
                <Compass className="w-3.5 h-3.5 text-[#38BDF8] shrink-0" />
                <span className="truncate">
                  {aircraftKnown && selectedFamilyId === detectedFamilyId
                    ? `${flight.aircraftType || flight.aircraftCode} · ${layout.configLabel}`
                    : `Generic ${layout.configLabel} (${layout.exampleAircraft})`}
                </span>
              </span>
              <input
                type="text"
                value={quickInput}
                onChange={(e) => handleQuickSeatChange(e.target.value)}
                placeholder="Seat (e.g. 14F)"
                className="w-32 px-2.5 py-1.5 rounded-lg bg-white/[0.06] border border-white/10 text-[16px] sm:text-[11px] font-mono-tabular text-white placeholder:text-[11px] placeholder:text-white/40 focus:outline-none focus:border-[#0A84FF]"
              />
            </div>

            {/* User-Selectable Aircraft Family Pills */}
            <div className="space-y-1.5">
              <div className="text-[10px] font-medium text-white/45">
                {aircraftKnown
                  ? 'Aircraft family (change if airline swaps equipment)'
                  : 'Aircraft unconfirmed — choose a generic cabin family'}
              </div>
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
                {CABIN_FAMILIES.map((fam) => {
                  const active = fam.id === selectedFamilyId;
                  return (
                    <button
                      key={fam.id}
                      type="button"
                      onClick={() => handleSelectFamily(fam.id)}
                      title={`${fam.configLabel}: ${fam.exampleAircraft}`}
                      className={`min-h-[34px] px-2.5 rounded-full border text-[11px] font-semibold whitespace-nowrap transition cursor-pointer shrink-0 ${
                        active
                          ? 'bg-white text-black border-white'
                          : 'bg-white/[0.06] text-white/75 border-white/10 hover:bg-white/[0.12] hover:text-white'
                      }`}
                    >
                      {fam.shortLabel}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* General Wing-View & Cabin-Noise Guidance (Never claims an unverified exact row is best) */}
            <div className="rounded-xl bg-white/[0.04] border border-white/[0.07] px-3 py-2 text-[11px] text-white/70 leading-snug space-y-1">
              <div className="font-semibold text-white/90">
                {selectedRow < layout.wingStart
                  ? 'Forward of wing · Quieter zone'
                  : overWing
                  ? 'Over wing · Wing & engine zone'
                  : 'Behind wing · Aft zone'}
              </div>
              <p>
                {selectedRow < layout.wingStart
                  ? layout.aheadWingNote
                  : overWing
                  ? layout.overWingNote
                  : layout.behindWingNote}
              </p>
              <p className="text-[10px] text-white/45">
                Generic reference diagram — check your airline or aeroLOPA below for exact window alignment and exit rows.
              </p>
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

          {/* Post-Seat Flight Date & Real Flight Sync Card (Answers: "After Picking Seat Be Able To Add Date Again So it Syncs The Flight") */}
          <div
            ref={syncSectionRef}
            className="rounded-2xl bg-[#090A0D] border border-white/[0.1] p-3.5 space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-bold text-white">
                <Calendar className="w-3.5 h-3.5 text-[#30D158] shrink-0" />
                <span>Flight Date &amp; Live Sync</span>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setSyncDate(todayIso)}
                  className={`px-2.5 py-1 rounded-full text-[10.5px] font-semibold transition cursor-pointer ${
                    syncDate === todayIso
                      ? 'bg-white text-black'
                      : 'bg-white/[0.07] text-white/70 hover:text-white'
                  }`}
                >
                  Today
                </button>
                <button
                  type="button"
                  onClick={() => setSyncDate(tomorrowIso)}
                  className={`px-2.5 py-1 rounded-full text-[10.5px] font-semibold transition cursor-pointer ${
                    syncDate === tomorrowIso
                      ? 'bg-white text-black'
                      : 'bg-white/[0.07] text-white/70 hover:text-white'
                  }`}
                >
                  Tomorrow
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <label className="block space-y-1">
                <span className="text-[10px] font-medium text-white/45">Date</span>
                <input
                  type="date"
                  value={syncDate}
                  onChange={(e) => setSyncDate(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-xl bg-white/[0.06] border border-white/12 text-[13px] font-mono-tabular text-white focus:outline-none focus:border-[#38BDF8]"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[10px] font-medium text-white/45">Departs (Local)</span>
                <input
                  type="time"
                  value={syncTime}
                  onChange={(e) => setSyncTime(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-xl bg-white/[0.06] border border-white/12 text-[13px] font-mono-tabular text-white focus:outline-none focus:border-[#38BDF8]"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[10px] font-medium text-white/45">Flight # (optional)</span>
                <input
                  type="text"
                  value={syncFlightNumber}
                  onChange={(e) => setSyncFlightNumber(e.target.value.toUpperCase())}
                  placeholder="e.g. DL 5780"
                  className="w-full px-2.5 py-1.5 rounded-xl bg-white/[0.06] border border-white/12 text-[13px] font-mono-tabular text-white placeholder:text-white/35 focus:outline-none focus:border-[#38BDF8]"
                />
              </label>
            </div>

            {pairFlights.length > 0 && (
              <div className="space-y-1.5 pt-0.5">
                <div className="text-[10px] font-medium text-white/50 flex items-center gap-1">
                  <Plane className="w-3 h-3 text-[#38BDF8]" />
                  <span>
                    Tap a real {flight.origin.iata} → {flight.destination.iata} flight to sync radar &amp; times:
                  </span>
                </div>
                <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
                  {pairFlights.map((opt) => {
                    const isPicked =
                      syncFlightNumber.replace(/\s+/g, '') === opt.flightNumber.replace(/\s+/g, '');
                    return (
                      <button
                        key={opt.flightNumber}
                        type="button"
                        onClick={() => handlePickPairFlight(opt)}
                        className={`min-h-[30px] px-2.5 rounded-full border text-[11px] font-semibold whitespace-nowrap flex items-center gap-1.5 transition cursor-pointer shrink-0 ${
                          isPicked
                            ? 'bg-[#30D158]/20 border-[#30D158]/60 text-[#86EFAC]'
                            : 'bg-white/[0.05] border-white/10 text-white/80 hover:bg-white/[0.12]'
                        }`}
                      >
                        <span className="font-mono-tabular font-bold">{opt.flightNumber}</span>
                        {opt.isLiveNow ? (
                          <span className="text-[9.5px] text-[#30D158] font-bold">● Live</span>
                        ) : opt.usualDepLocal ? (
                          <span className="text-[10px] text-white/55 font-mono-tabular">
                            {(() => {
                              const hm = opt.usualDepLocal.match(/^(\d{1,2}):(\d{2})$/);
                              if (!hm) return opt.usualDepLocal;
                              const h24 = Number(hm[1]) % 24;
                              return `${h24 % 12 === 0 ? 12 : h24 % 12}:${hm[2]} ${h24 >= 12 ? 'PM' : 'AM'}`;
                            })()}
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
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
            className="w-full min-h-[46px] rounded-full bg-white hover:bg-white/90 active:scale-[0.99] text-black font-bold text-sm flex items-center justify-center gap-2 transition cursor-pointer"
          >
            <Check className="w-4 h-4 stroke-[2.5]" />
            <span>
              {syncFlightNumber.trim()
                ? `Save Seat ${seatCode} & Sync ${syncFlightNumber.trim()}`
                : `Save Seat ${seatCode} · ${seatMeta.label}`}
            </span>
          </button>
        </div>
      </motion.div>
    </motion.div>
  );
};
