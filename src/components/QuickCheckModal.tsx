import React, { useMemo, useState } from 'react';
import { X, ArrowRight, ChevronDown, Sparkles, Compass, WifiOff, Moon } from 'lucide-react';
import type { FlightRecord } from '../types/flight';
import { findAirport } from '../data/airports';
import { buildRouteGuideFlight } from '../utils/routePlanner';
import { computeRouteSunGlare } from '../utils/visibility';
import { WindowSeatLogo } from './WindowSeatLogo';

interface QuickCheckModalProps {
  onSelectRoute: (flight: FlightRecord) => void;
  onClose: () => void;
}

const FEATURED_ROUTES = [
  { label: 'JFK → LHR', origin: 'JFK', dest: 'LHR', tag: 'Greenland & Aurora' },
  { label: 'KOA → HNL', origin: 'KOA', dest: 'HNL', tag: 'Maui & Diamond Head' },
  { label: 'SFO → NRT', origin: 'SFO', dest: 'NRT', tag: 'Mt. Fuji & Aleutians' },
  { label: 'LGA → MKE', origin: 'LGA', dest: 'MKE', tag: 'NYC Skyline & Great Lakes' },
];

const FAQS = [
  {
    q: 'Which side should I sit on to sleep?',
    a: 'Pick the shaded side opposite the sun. Window Seat calculates exact solar azimuth across your flight path so you can choose a cooler, darker cabin for sleeping—or the sunny side for golden hour.',
  },
  {
    q: 'How accurate are the window-seat landmark timings?',
    a: 'We interpolate your flight along a 3D spherical great-circle path with realistic climb, cruise, and approach altitudes, then re-score Left vs. Right live using Open-Meteo cloud cover, sun glare, and NOAA aurora Kp.',
  },
  {
    q: 'Does Window Seat work in Airplane Mode?',
    a: 'Yes! Tap the Wi-Fi icon on the map rail before takeoff to cache your route, landmarks, and offline globe. Once airborne, the timeline advances smoothly even with zero Wi-Fi—or syncs live GPS via ADS-B on plane Wi-Fi.',
  },
];

export const QuickCheckModal: React.FC<QuickCheckModalProps> = ({
  onSelectRoute,
  onClose,
}) => {
  const [origin, setOrigin] = useState('');
  const [dest, setDest] = useState('');
  const [openFaq, setOpenFaq] = useState<number | null>(0);

  const quickResult = useMemo(() => {
    const o = findAirport(origin);
    const d = findAirport(dest);
    if (!o || !d || o.iata === d.iata) return null;
    const flight = buildRouteGuideFlight({ originQuery: o.iata, destinationQuery: d.iata });
    const glare = computeRouteSunGlare(flight);
    return { flight, glare };
  }, [origin, dest]);

  const handleLaunch = (originCode: string, destCode: string) => {
    const flight = buildRouteGuideFlight({ originQuery: originCode, destinationQuery: destCode });
    onSelectRoute(flight);
    onClose();
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-[70] bg-black/80 backdrop-blur-xl flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg max-h-[88dvh] overflow-y-auto sheet-scroll rounded-[28px] ios-glass-sheet border border-white/15 p-5 sm:p-6 space-y-5"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <WindowSeatLogo className="w-9 h-9 shrink-0" />
            <div>
              <h2 className="text-lg font-bold text-white tracking-tight leading-tight">
                Window Seat
              </h2>
              <p className="text-xs text-white/55 mt-0.5">
                Pick the best side before you book—and never miss a sight in flight.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close quick check"
            className="w-8 h-8 rounded-full bg-white/[0.1] hover:bg-white/[0.18] flex items-center justify-center text-white transition shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Instant 3-Second Quick Check */}
        <div className="ios-glass-card rounded-[22px] p-4 space-y-3">
          <div className="text-[11px] font-bold uppercase tracking-wider text-white/55">
            Instant Window Seat Check
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <input
              type="text"
              value={origin}
              onChange={(e) => setOrigin(e.target.value)}
              placeholder="From (e.g. JFK)"
              className="h-11 px-3.5 rounded-xl bg-white/[0.06] border border-white/12 text-sm text-white placeholder:text-white/40 focus:outline-none focus:border-white/35"
            />
            <input
              type="text"
              value={dest}
              onChange={(e) => setDest(e.target.value)}
              placeholder="To (e.g. LHR)"
              className="h-11 px-3.5 rounded-xl bg-white/[0.06] border border-white/12 text-sm text-white placeholder:text-white/40 focus:outline-none focus:border-white/35"
            />
          </div>

          {quickResult ? (
            <div className="rounded-2xl bg-white/[0.06] border border-white/15 p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-[#30D158]">
                    Best for Views
                  </div>
                  <div className="text-sm font-bold text-white">
                    Sit on the{' '}
                    {quickResult.flight.aiOverview.recommendedSide === 'LEFT'
                      ? 'Left (Seat A)'
                      : 'Right (Seat F/K)'}
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-[#A5B4FC]">
                    Best to Sleep
                  </div>
                  <div className="text-xs font-semibold text-white">
                    {quickResult.glare.isFullNight
                      ? 'Either (Night)'
                      : quickResult.glare.shadeSide === 'LEFT'
                      ? 'Left (Shaded)'
                      : 'Right (Shaded)'}
                  </div>
                </div>
              </div>
              <p className="text-xs text-white/75 leading-relaxed">
                {quickResult.flight.aiOverview.recommendationReason}
              </p>
              <button
                type="button"
                onClick={() => {
                  onSelectRoute(quickResult.flight);
                  onClose();
                }}
                className="w-full h-10 rounded-full bg-white text-black text-xs font-bold flex items-center justify-center gap-1.5 hover:bg-white/90 active:scale-[0.98] transition"
              >
                <span>Open 3D Flight Path &amp; Timeline</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <div className="flex flex-wrap gap-1.5 pt-0.5">
              {FEATURED_ROUTES.map((r) => (
                <button
                  key={r.label}
                  type="button"
                  onClick={() => handleLaunch(r.origin, r.dest)}
                  className="px-3 py-1.5 rounded-full bg-white/[0.07] hover:bg-white/[0.15] border border-white/10 text-[11px] font-semibold text-white transition"
                >
                  {r.label} <span className="text-white/45 font-normal">· {r.tag}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* 3 Core Pillars */}
        <div className="grid grid-cols-3 gap-2">
          <div className="ios-glass-card rounded-2xl p-3 space-y-1">
            <Compass className="w-4 h-4 text-[#38BDF8]" />
            <div className="text-xs font-bold text-white">3D Window View</div>
            <div className="text-[10.5px] text-white/55 leading-snug">
              Look out Left, Right, Cockpit, or 360° Orbit.
            </div>
          </div>
          <div className="ios-glass-card rounded-2xl p-3 space-y-1">
            <Moon className="w-4 h-4 text-[#FACC15]" />
            <div className="text-xs font-bold text-white">Sun &amp; Sleep</div>
            <div className="text-[10.5px] text-white/55 leading-snug">
              Live glare, twilight, and best shaded side.
            </div>
          </div>
          <div className="ios-glass-card rounded-2xl p-3 space-y-1">
            <WifiOff className="w-4 h-4 text-[#30D158]" />
            <div className="text-xs font-bold text-white">Offline Ready</div>
            <div className="text-[10.5px] text-white/55 leading-snug">
              Works in Airplane Mode + live ADS-B sync.
            </div>
          </div>
        </div>

        {/* Expandable FAQs */}
        <div className="space-y-1.5">
          <div className="text-[11px] font-bold uppercase tracking-wider text-white/55 px-1 flex items-center gap-1.5">
            <Sparkles className="w-3 h-3" />
            <span>How Window Seat Works</span>
          </div>
          <div className="ios-glass-card rounded-[20px] divide-y divide-white/[0.08] overflow-hidden">
            {FAQS.map((item, i) => (
              <div key={item.q}>
                <button
                  type="button"
                  onClick={() => setOpenFaq((prev) => (prev === i ? null : i))}
                  className="w-full px-4 py-3 text-left flex items-center justify-between gap-2 text-xs font-semibold text-white hover:bg-white/[0.04] transition"
                >
                  <span>{item.q}</span>
                  <ChevronDown
                    className={`w-4 h-4 text-white/50 shrink-0 transition-transform ${
                      openFaq === i ? 'rotate-180' : ''
                    }`}
                  />
                </button>
                {openFaq === i && (
                  <p className="px-4 pb-3.5 text-xs text-white/65 leading-relaxed">
                    {item.a}
                  </p>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
