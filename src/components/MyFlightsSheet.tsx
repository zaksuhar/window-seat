import React from 'react';
import {
  Plus,
  ArrowUpRight,
  ArrowDownRight,
  ChevronRight,
  Armchair,
  WifiOff,
  X,
  History,
  Trash2,
} from 'lucide-react';
import type { FlightRecord, PassportHistoryEntry } from '../types/flight';
import { getFlightPrimaryTitle, hasRealFlightNumber } from '../utils/flightDisplay';
import { computeDaysUntil } from '../utils/flightSchedule';
import { AirlineEmblem } from './AirlineEmblem';
import type { DockDetent } from './FlightDetailSheet';
import { PassportIcon } from './PassportIcon';

interface MyFlightsSheetProps {
  flights: FlightRecord[];
  passportHistory: PassportHistoryEntry[];
  dockDetent: DockDetent;
  onSelectFlight: (flight: FlightRecord) => void;
  onSelectPastFlight?: (flight: FlightRecord) => void;
  onOpenAddFlight: () => void;
  onQuickSelectSeat: (flight: FlightRecord) => void;
  onDeleteFlight?: (flightId: string) => void;
  onExpandToHalf: () => void;
  onClose: () => void;
}

export const MyFlightsSheet: React.FC<MyFlightsSheetProps> = ({
  flights,
  passportHistory,
  dockDetent,
  onSelectFlight,
  onSelectPastFlight,
  onOpenAddFlight,
  onQuickSelectSeat,
  onDeleteFlight,
  onExpandToHalf,
  onClose,
}) => {
  const pastEntries = passportHistory.filter(
    (entry) => !flights.some((f) => f.id === entry.flightId)
  );
  const passportMiles = pastEntries.reduce((sum, e) => sum + (e.distanceMiles || 0), 0);

  // DOCK STATE 1: Compact Passport Pill (~74px)
  if (dockDetent === 'pill') {
    return (
      <div
        onClick={onExpandToHalf}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onExpandToHalf();
          }
        }}
        className="h-full px-4 flex items-center justify-between gap-3 cursor-pointer select-none"
      >
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-full bg-white/[0.12] flex items-center justify-center text-white shrink-0">
            <PassportIcon className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="text-[16px] font-bold text-white tracking-tight leading-tight truncate">
              My Flights
            </div>
            <div className="text-[12px] font-medium text-white/55 truncate mt-0.5">
              {flights.length} upcoming
              {pastEntries.length > 0 ? ` · ${pastEntries.length} in passport` : ''}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onClose();
          }}
          aria-label="Close my flights"
          className="w-9 h-9 rounded-full bg-white/[0.1] hover:bg-white/[0.18] active:scale-95 flex items-center justify-center text-white transition shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full bg-transparent overflow-hidden">
      {/* Unified Title Header */}
      <div className="flex items-center justify-between gap-3 px-5 pt-2 lg:pt-4 pb-3.5 border-b border-white/[0.08]">
        <div className="min-w-0">
          <h1 className="text-[22px] font-bold tracking-tight text-white leading-tight truncate">
            My Flights
          </h1>
          <p className="text-[12px] text-white/55 mt-0.5 truncate">
            {flights.length} upcoming
            {pastEntries.length > 0 ? ` · ${pastEntries.length} in passport` : ''}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onOpenAddFlight}
            aria-label="Add flight or check route"
            className="min-h-[36px] px-3.5 rounded-full bg-white/18 hover:bg-white/26 border border-white/15 active:scale-95 text-white text-xs font-semibold flex items-center gap-1.5 transition"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Flight</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Back to active flight"
            className="min-w-[36px] min-h-[36px] rounded-full bg-white/[0.1] hover:bg-white/[0.18] active:scale-95 text-white flex items-center justify-center transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Scrollable Flights List */}
      <div className="flex-1 overflow-y-auto overflow-x-hidden sheet-scroll">
        <div className="divide-y divide-white/[0.08]">
          {flights.length === 0 ? (
            <div className="px-5 py-8 space-y-5">
              <div className="ios-glass-card rounded-[24px] p-5 text-center space-y-3">
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/[0.08] text-[10px] font-semibold uppercase tracking-wider text-[#38BDF8]">
                  Window Seat Guide
                </div>
                <h2 className="text-xl font-bold text-white tracking-tight leading-snug">
                  Which side of the plane has the best view?
                </h2>
                <p className="text-xs text-white/60 leading-relaxed">
                  Check any flight route for Left vs. Right window ratings, real-time sun glare, clouds, and landmarks—even offline.
                </p>
                <button
                  type="button"
                  onClick={onOpenAddFlight}
                  className="w-full min-h-[44px] px-5 rounded-full bg-white hover:bg-white/90 active:scale-[0.98] text-black text-sm font-semibold flex items-center justify-center gap-1.5 transition"
                >
                  <Plus className="w-4 h-4" />
                  <span>Check a Route or Scan Gmail</span>
                </button>
              </div>

              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="ios-glass-card rounded-2xl p-3">
                  <div className="text-xs font-bold text-white">Sun Glare</div>
                  <div className="text-[10px] text-white/55 mt-0.5">Shade vs. Sun</div>
                </div>
                <div className="ios-glass-card rounded-2xl p-3">
                  <div className="text-xs font-bold text-white">3D Terrain</div>
                  <div className="text-[10px] text-white/55 mt-0.5">Peaks &amp; Coasts</div>
                </div>
                <div className="ios-glass-card rounded-2xl p-3">
                  <div className="text-xs font-bold text-white">Offline PWA</div>
                  <div className="text-[10px] text-white/55 mt-0.5">Airplane Mode</div>
                </div>
              </div>
            </div>
          ) : (
            flights.map((flight) => {
              const seatConfirmed = !!flight.seat?.confirmedBeforeTakeoff;
              const recSide = flight.aiOverview.recommendedSide;
              const recScore =
                recSide === 'LEFT'
                  ? flight.aiOverview.leftRating
                  : flight.aiOverview.rightRating;
              const dynamicDays = computeDaysUntil(flight);
              const isUndatedGuide =
                flight.isRoutePreview && flight.dateLabel === 'Explore Route';

              return (
                <div
                  key={flight.id}
                  onClick={() => onSelectFlight(flight)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectFlight(flight);
                    }
                  }}
                  className="w-full text-left px-5 py-4 hover:bg-white/[0.03] active:bg-white/[0.05] transition cursor-pointer flex items-start gap-4"
                >
                  {/* Flighty Big Countdown Column */}
                  <div className="w-12 shrink-0 pt-0.5 text-center">
                    {flight.status === 'In Flight' ? (
                      <>
                        <div className="font-display text-base font-extrabold text-[#30D158] tracking-tight">
                          LIVE
                        </div>
                        <div className="text-[10px] font-medium text-[#30D158]/80 uppercase tracking-wider">
                          Air
                        </div>
                      </>
                    ) : isUndatedGuide ? (
                      <>
                        <div className="font-display text-xs font-extrabold text-[#0A84FF] tracking-tight">
                          GUIDE
                        </div>
                        <div className="text-[10px] font-medium text-[#8E8E93] uppercase tracking-wider mt-1">
                          Route
                        </div>
                      </>
                    ) : dynamicDays === 0 ? (
                      <>
                        <div className="font-display text-xs font-extrabold text-[#30D158] tracking-tight">
                          TODAY
                        </div>
                        <div className="text-[10px] font-medium text-[#8E8E93] uppercase tracking-wider mt-1">
                          Soon
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="font-display text-[26px] font-bold text-white tabular-nums leading-none">
                          {dynamicDays}
                        </div>
                        <div className="text-[10px] font-medium text-[#8E8E93] uppercase tracking-wider mt-1">
                          {dynamicDays === 1 ? 'Day' : 'Days'}
                        </div>
                      </>
                    )}
                  </div>

                  {/* Flight Row Content */}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <AirlineEmblem
                          airlineCode={flight.airlineCode}
                          brandColor={flight.brandColor}
                          size="sm"
                        />
                        <span className="font-mono-tabular text-xs font-semibold text-[#8E8E93] truncate">
                          {hasRealFlightNumber(flight)
                            ? getFlightPrimaryTitle(flight)
                            : 'Route Preview'}
                        </span>
                        {flight.offlinePackDownloaded && (
                          <WifiOff
                            className="w-3 h-3 text-[#30D158]/80 shrink-0"
                            aria-label="Offline cached"
                          />
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="text-xs text-[#8E8E93] tabular-nums">
                          {flight.dateLabel}
                        </span>
                        {onDeleteFlight && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onDeleteFlight(flight.id);
                            }}
                            aria-label={`Remove ${getFlightPrimaryTitle(flight)}`}
                            title="Remove flight"
                            className="w-7 h-7 rounded-full hover:bg-red-500/15 text-white/35 hover:text-red-400 flex items-center justify-center transition"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="mt-1 flex items-center justify-between gap-2">
                      <h2 className="text-[17px] font-semibold text-white tracking-tight truncate">
                        {flight.origin.city} to {flight.destination.city}
                      </h2>
                      <ChevronRight className="w-4 h-4 text-[#636366] shrink-0" />
                    </div>

                    <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] tabular-nums">
                      <span className="inline-flex items-center gap-1 text-slate-300">
                        <ArrowUpRight className="w-3.5 h-3.5 text-[#8E8E93]" />
                        <span className="font-semibold text-[#8E8E93]">{flight.origin.iata}</span>
                        <span className="font-medium text-white">{flight.departureLocalLabel}</span>
                      </span>
                      <span className="inline-flex items-center gap-1 text-slate-300">
                        <ArrowDownRight className="w-3.5 h-3.5 text-[#8E8E93]" />
                        <span className="font-semibold text-[#8E8E93]">{flight.destination.iata}</span>
                        <span className="font-medium text-white">{flight.arrivalLocalLabel}</span>
                      </span>
                    </div>

                    {/* Seat Number & POI Sight Count Row */}
                    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                      {seatConfirmed ? (
                        <div className="flex flex-wrap items-center gap-2 text-xs text-white/60">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onQuickSelectSeat(flight);
                            }}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/[0.1] hover:bg-white/[0.18] border border-white/15 text-white font-semibold transition"
                          >
                            <Armchair className="w-3.5 h-3.5 text-[#38BDF8]" />
                            <span>
                              Seat {flight.seat!.code} ({flight.seat!.side === 'LEFT' ? 'L' : 'R'})
                            </span>
                          </button>
                          <span className="text-white/75 font-medium tabular-nums">
                            {
                              flight.pois.filter(
                                (p) => p.side === flight.seat!.side || p.side === 'BOTH'
                              ).length
                            }{' '}
                            sights
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="text-white/50">
                            Best {recSide === 'LEFT' ? 'L' : 'R'} ({recScore.toFixed(1)})
                          </span>
                        </div>
                      ) : (
                        <div className="flex flex-wrap items-center gap-2.5">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onQuickSelectSeat(flight);
                            }}
                            className="min-h-[34px] px-3 rounded-full bg-white/[0.08] hover:bg-white/[0.15] border border-white/12 text-white/90 text-xs font-semibold flex items-center gap-1.5 transition"
                          >
                            <Armchair className="w-3.5 h-3.5 text-white/75" />
                            <span>Pick Seat</span>
                          </button>
                          <span className="text-xs text-white/55 tabular-nums">
                            Best: <span className="text-white/85 font-semibold">{recSide === 'LEFT' ? 'Left' : 'Right'}</span> · {flight.pois.length} {flight.pois.length === 1 ? 'sight' : 'sights'}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Passport · Past Flights Archive */}
        {pastEntries.length > 0 && (
          <div className="border-t border-white/[0.1] mt-2">
            <div className="px-5 py-3 flex items-center justify-between bg-white/[0.02]">
              <div className="flex items-center gap-2">
                <History className="w-3.5 h-3.5 text-white/60" />
                <span className="text-[11px] font-bold uppercase tracking-wider text-white/65">
                  Passport · Past Flights
                </span>
              </div>
              <span className="text-[11px] font-medium text-white/45 tabular-nums">
                {pastEntries.length} {pastEntries.length === 1 ? 'trip' : 'trips'} ·{' '}
                {passportMiles.toLocaleString()} mi
              </span>
            </div>

            <div className="divide-y divide-white/[0.06]">
              {pastEntries.map((entry) => {
                const canOpen = !!(entry.flightSnapshot && onSelectPastFlight);
                const routeHeadline =
                  entry.originCity && entry.destinationCity
                    ? `${entry.originCity} to ${entry.destinationCity}`
                    : `${entry.originIata} → ${entry.destinationIata}`;

                return (
                  <div
                    key={entry.flightId}
                    onClick={() => {
                      if (canOpen) {
                        onSelectPastFlight!(entry.flightSnapshot!);
                      }
                    }}
                    role={canOpen ? 'button' : undefined}
                    tabIndex={canOpen ? 0 : undefined}
                    onKeyDown={(e) => {
                      if (canOpen && (e.key === 'Enter' || e.key === ' ')) {
                        e.preventDefault();
                        onSelectPastFlight!(entry.flightSnapshot!);
                      }
                    }}
                    className={`px-5 py-3.5 flex items-center gap-3.5 transition ${
                      canOpen
                        ? 'hover:bg-white/[0.03] active:bg-white/[0.05] cursor-pointer'
                        : ''
                    }`}
                  >
                    <div className="w-12 shrink-0 flex flex-col items-center justify-center text-center">
                      {entry.airlineCode ? (
                        <AirlineEmblem
                          airlineCode={entry.airlineCode}
                          brandColor={entry.brandColor || '#636366'}
                          size="sm"
                        />
                      ) : (
                        <PassportIcon className="w-5 h-5 text-white/45" />
                      )}
                      <span className="text-[10px] font-semibold text-white/45 uppercase tracking-wider mt-1">
                        Flown
                      </span>
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono-tabular text-xs font-semibold text-white/55 truncate">
                          {entry.flightNumber}
                        </span>
                        <span className="text-xs text-white/45 tabular-nums shrink-0">
                          {entry.dateLabel}
                        </span>
                      </div>

                      <div className="mt-0.5 flex items-center justify-between gap-2">
                        <h3 className="text-[15px] font-semibold text-white/85 tracking-tight truncate">
                          {routeHeadline}
                        </h3>
                        {canOpen && <ChevronRight className="w-4 h-4 text-[#636366] shrink-0" />}
                      </div>

                      <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-white/50 tabular-nums">
                        <span>
                          {entry.originIata}
                          {entry.departureLocalLabel ? ` ${entry.departureLocalLabel}` : ''} →{' '}
                          {entry.destinationIata}
                          {entry.arrivalLocalLabel ? ` ${entry.arrivalLocalLabel}` : ''}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{entry.distanceMiles.toLocaleString()} mi</span>
                        {entry.flightSnapshot?.seat?.code && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-white/75 font-medium">
                              Seat {entry.flightSnapshot.seat.code}
                            </span>
                          </>
                        )}
                        {entry.flightSnapshot?.pois && entry.flightSnapshot.pois.length > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{entry.flightSnapshot.pois.length} sights</span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
