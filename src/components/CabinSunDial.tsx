import React, { useMemo } from 'react';
import { Moon, Eye, Armchair } from 'lucide-react';
import type { FlightRecord } from '../types/flight';
import { buildFlightTrackCoords, computeBearingDeg, getPlanePosition } from '../utils/flightTrack';
import {
  computeSunAzimuthDeg,
  computeSunElevationDeg,
  getCrossingTimestampMs,
  type RouteSunGlareSummary,
} from '../utils/visibility';

interface CabinSunDialProps {
  flight: FlightRecord;
  sunGlare: RouteSunGlareSummary;
  recommendedSide: 'LEFT' | 'RIGHT';
}

interface SunSample {
  progressPct: number;
  relAngleDeg: number;
  elevationDeg: number;
  phase: 'day' | 'twilight' | 'night';
}

export const CabinSunDial: React.FC<CabinSunDialProps> = ({
  flight,
  sunGlare,
  recommendedSide,
}) => {
  const samples = useMemo<SunSample[]>(() => {
    const coords = buildFlightTrackCoords(flight);
    if (coords.length < 2) return [];
    const out: SunSample[] = [];
    const steps = 16;
    for (let i = 0; i <= steps; i++) {
      const pct = (i / steps) * 100;
      const { pos, nextPos } = getPlanePosition(coords, pct);
      const heading = computeBearingDeg(pos, nextPos);
      const ts = getCrossingTimestampMs(flight, pct);
      const elev = computeSunElevationDeg(pos[1], pos[0], ts);
      const az = computeSunAzimuthDeg(pos[1], pos[0], ts);
      let rel = ((az - heading + 540) % 360) - 180;
      if (rel < -180) rel += 360;
      const phase: 'day' | 'twilight' | 'night' =
        elev > 6 ? 'day' : elev >= -6 ? 'twilight' : 'night';
      out.push({ progressPct: pct, relAngleDeg: rel, elevationDeg: elev, phase });
    }
    return out;
  }, [flight]);

  const sleepSideShort = sunGlare.isFullNight
    ? 'Either Side'
    : sunGlare.shadeSide === 'LEFT'
    ? 'Left (A)'
    : 'Right (F/K)';
  const sleepSub = sunGlare.isFullNight
    ? 'Full night · 0% glare'
    : `${sunGlare.shadeSide === 'LEFT' ? sunGlare.leftSunPct : sunGlare.rightSunPct}% sun · cooler`;
  const viewSideShort = recommendedSide === 'LEFT' ? 'Left (A)' : 'Right (F/K)';
  const viewSideCount = flight.pois.filter(
    (p) => p.side === recommendedSide || p.side === 'BOTH'
  ).length;
  const wingFreeRows =
    flight.aircraftCode?.startsWith('B78') || flight.aircraftCode?.startsWith('B77') || flight.aircraftCode?.startsWith('A35')
      ? 'Rows 1–14 / 30+'
      : 'Rows 1–10 / 22+';

  return (
    <div className="space-y-2">
      {/* Full-Width Airplane Sun Path Card + Little 3D Plane Render in Top-Right */}
      <div className="ios-glass-card rounded-[20px] p-3.5 space-y-2.5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            {/* Compact Nose-Up Cabin Sun Compass */}
            <div className="w-[62px] h-[62px] shrink-0">
              <svg viewBox="0 0 100 100" className="w-full h-full">
                <circle
                  cx="50"
                  cy="50"
                  r="40"
                  fill="rgba(255,255,255,0.03)"
                  stroke="rgba(255,255,255,0.14)"
                  strokeWidth="1.4"
                />
                <text x="50" y="9" textAnchor="middle" fill="rgba(255,255,255,0.45)" fontSize="6.5" fontWeight="600">
                  NOSE
                </text>
                <text x="5" y="53" textAnchor="middle" fill="rgba(255,255,255,0.45)" fontSize="7.5" fontWeight="700">
                  L
                </text>
                <text x="95" y="53" textAnchor="middle" fill="rgba(255,255,255,0.45)" fontSize="7.5" fontWeight="700">
                  R
                </text>
                {samples.map((s, idx) => {
                  const rad = ((s.relAngleDeg - 90) * Math.PI) / 180;
                  const cx = 50 + Math.cos(rad) * 32;
                  const cy = 50 + Math.sin(rad) * 32;
                  const isDay = s.phase === 'day';
                  const isTwilight = s.phase === 'twilight';
                  return (
                    <circle
                      key={idx}
                      cx={cx}
                      cy={cy}
                      r={isDay ? 2.8 : isTwilight ? 2.6 : 1.8}
                      fill={isDay ? '#FACC15' : isTwilight ? '#FF9F0A' : 'none'}
                      stroke={isDay ? '#FDE047' : isTwilight ? '#FF9F0A' : 'rgba(255,255,255,0.28)'}
                      strokeWidth={isDay || isTwilight ? 0.6 : 1}
                    />
                  );
                })}
                <path
                  d="M50 35 L52.3 45.5 L62.5 51 L62.5 53.5 L52 51.5 L51.6 59 L56 61.5 L56 63.5 L50 62 L44 63.5 L44 61.5 L48.4 59 L48 51.5 L37.5 53.5 L37.5 51 L47.7 45.5 Z"
                  fill="rgba(255,255,255,0.9)"
                />
              </svg>
            </div>

            <div className="min-w-0">
              <div className="text-[11px] font-bold uppercase tracking-wider text-white/55">
                Cabin Sun Path
              </div>
              <div className="text-xs font-semibold text-white leading-snug mt-0.5">
                {sunGlare.isFullNight
                  ? 'Full night crossing with zero cabin glare'
                  : `${sunGlare.solarEventLabel} · Shade favors ${sunGlare.shadeSide === 'LEFT' ? 'Left (A)' : 'Right (F/K)'}`}
              </div>
            </div>
          </div>

          {/* Little 3D-Shaded Isometric Plane Render in Top-Right */}
          <div className="shrink-0 w-[68px] h-[44px] flex items-center justify-center">
            <svg viewBox="0 0 110 64" className="w-full h-full drop-shadow-[0_6px_12px_rgba(0,0,0,0.65)]">
              <defs>
                <linearGradient id="ws-fuselage" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#FFFFFF" />
                  <stop offset="55%" stopColor="#CBD5E1" />
                  <stop offset="100%" stopColor="#64748B" />
                </linearGradient>
                <linearGradient id="ws-wing" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stopColor="#E2E8F0" />
                  <stop offset="100%" stopColor="#475569" />
                </linearGradient>
              </defs>
              {/* Soft ground shadow */}
              <ellipse cx="56" cy="56" rx="34" ry="4" fill="rgba(0,0,0,0.45)" />
              {/* Far wing */}
              <path d="M52 29 L76 16 L82 18 L62 31 Z" fill="#64748B" />
              {/* Tail fin tinted with airline brandColor */}
              <path
                d="M16 32 L10 14 L18 14 L28 30 Z"
                fill={flight.brandColor || '#38BDF8'}
              />
              {/* Fuselage */}
              <path
                d="M16 32 C16 28 24 26 40 26 L82 26 C94 26 102 30 103 33 C102 36 94 38 82 38 L24 37 C18 37 16 35 16 32 Z"
                fill="url(#ws-fuselage)"
              />
              {/* Cockpit glass */}
              <path d="M90 28 L97 30 L96 32 L89 31 Z" fill="#0F172A" />
              {/* Near swept wing + engine pod */}
              <path d="M44 35 L70 50 L78 49 L58 34 Z" fill="url(#ws-wing)" />
              <ellipse cx="62" cy="44" rx="6" ry="3.2" fill={flight.brandColor || '#38BDF8'} />
              <ellipse cx="67.5" cy="44" rx="1.6" ry="2.8" fill="#0F172A" />
            </svg>
          </div>
        </div>

        {/* Full-Width Day / Twilight / Night Strip */}
        <div className="space-y-1">
          <div className="h-2 rounded-full overflow-hidden flex bg-white/[0.06]">
            {samples.map((s, idx) => (
              <div
                key={idx}
                className="flex-1 h-full"
                style={{
                  backgroundColor:
                    s.phase === 'day'
                      ? '#38BDF8'
                      : s.phase === 'twilight'
                      ? '#FF9F0A'
                      : '#3F3F46',
                }}
              />
            ))}
          </div>
          <div className="flex items-center justify-between text-[10px] text-white/50 font-medium">
            <span>Takeoff</span>
            <div className="flex items-center gap-3">
              <span className="inline-flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-[#38BDF8]" />
                Day
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-[#FF9F0A]" />
                Twilight
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-[#52525B]" />
                Night
              </span>
            </div>
            <span>Landing</span>
          </div>
        </div>
      </div>

      {/* 3 Equal-Size Boxes Underneath: Best to Sleep · Best Views · Best Rows (Wing-Free) — ZERO "..." truncation */}
      <div className="grid grid-cols-3 gap-2 items-stretch min-w-0">
        <div className="ios-glass-card rounded-[18px] p-3 flex flex-col justify-between gap-1.5 h-full">
          <div className="flex items-center justify-between gap-1">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-white/55">
              Sleep
            </span>
            <Moon className="w-3.5 h-3.5 text-[#A5B4FC] shrink-0" />
          </div>
          <div className="text-[12px] font-bold text-white leading-tight">
            {sleepSideShort}
          </div>
          <div className="text-[10px] text-white/55 leading-snug">
            {sleepSub}
          </div>
        </div>

        <div className="ios-glass-card rounded-[18px] p-3 flex flex-col justify-between gap-1.5 h-full">
          <div className="flex items-center justify-between gap-1">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-white/55">
              Views
            </span>
            <Eye className="w-3.5 h-3.5 text-[#30D158] shrink-0" />
          </div>
          <div className="text-[12px] font-bold text-white leading-tight">
            {viewSideShort}
          </div>
          <div className="text-[10px] text-white/55 leading-snug">
            {viewSideCount} scenic {viewSideCount === 1 ? 'sight' : 'sights'}
          </div>
        </div>

        <div className="ios-glass-card rounded-[18px] p-3 flex flex-col justify-between gap-1.5 h-full">
          <div className="flex items-center justify-between gap-1">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-white/55">
              Best Rows
            </span>
            <Armchair className="w-3.5 h-3.5 text-[#38BDF8] shrink-0" />
          </div>
          <div className="text-[12px] font-bold text-white leading-tight font-mono-tabular">
            {wingFreeRows}
          </div>
          <div className="text-[10px] text-white/55 leading-snug">
            Clear of wing
          </div>
        </div>
      </div>
    </div>
  );
};
