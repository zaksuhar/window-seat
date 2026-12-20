import React, { useMemo } from 'react';
import { Moon, Eye } from 'lucide-react';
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
    const steps = 14;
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
    ? 'Either'
    : sunGlare.shadeSide === 'LEFT'
    ? 'Left (A)'
    : 'Right (F/K)';
  const sleepSub = sunGlare.isFullNight
    ? 'Full night · 0% glare'
    : `${sunGlare.shadeSide === 'LEFT' ? sunGlare.leftSunPct : sunGlare.rightSunPct}% sun · shaded`;
  const viewSideShort = recommendedSide === 'LEFT' ? 'Left (A)' : 'Right (F/K)';
  const viewSideCount = flight.pois.filter(
    (p) => p.side === recommendedSide || p.side === 'BOTH'
  ).length;

  return (
    <div className="grid grid-cols-3 gap-2 min-w-0">
      {/* Mini Box 1: Compact Cabin Sun Dial + Day/Twilight/Night Strip */}
      <div className="ios-glass-card rounded-[18px] p-2.5 flex flex-col items-center justify-between gap-1.5">
        <div className="w-[56px] h-[56px]">
          <svg viewBox="0 0 100 100" className="w-full h-full">
            <circle
              cx="50"
              cy="50"
              r="40"
              fill="rgba(255,255,255,0.03)"
              stroke="rgba(255,255,255,0.14)"
              strokeWidth="1.4"
            />
            <text x="5" y="53" textAnchor="middle" fill="rgba(255,255,255,0.45)" fontSize="8" fontWeight="700">
              L
            </text>
            <text x="95" y="53" textAnchor="middle" fill="rgba(255,255,255,0.45)" fontSize="8" fontWeight="700">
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
                  r={isDay ? 3 : isTwilight ? 2.8 : 1.9}
                  fill={isDay ? '#FACC15' : isTwilight ? '#FF9F0A' : 'none'}
                  stroke={isDay ? '#FDE047' : isTwilight ? '#FF9F0A' : 'rgba(255,255,255,0.28)'}
                  strokeWidth={isDay || isTwilight ? 0.6 : 1}
                />
              );
            })}
            <path
              d="M50 35 L52.3 45.5 L62.5 51 L62.5 53.5 L52 51.5 L51.6 59 L56 61.5 L56 63.5 L50 62 L44 63.5 L44 61.5 L48.4 59 L48 51.5 L37.5 53.5 L37.5 51 L47.7 45.5 Z"
              fill="rgba(255,255,255,0.88)"
            />
          </svg>
        </div>

        {/* Thin Day / Twilight / Night Strip */}
        <div className="w-full space-y-1">
          <div className="h-1.5 rounded-full overflow-hidden flex bg-white/[0.06]">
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
          <div className="text-[9px] text-white/45 text-center truncate">
            Day / Twilight / Night
          </div>
        </div>
      </div>

      {/* Mini Box 2: Best to Sleep */}
      <div className="ios-glass-card rounded-[18px] p-3 flex flex-col justify-between gap-1.5">
        <div className="flex items-center justify-between gap-1">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-white/55 truncate">
            Best to Sleep
          </span>
          <Moon className="w-3.5 h-3.5 text-[#A5B4FC] shrink-0" />
        </div>
        <div className="text-[12px] font-bold text-white leading-tight truncate">
          {sleepSideShort}
        </div>
        <div className="text-[10px] text-white/55 leading-snug truncate">
          {sleepSub}
        </div>
      </div>

      {/* Mini Box 3: Best for Views */}
      <div className="ios-glass-card rounded-[18px] p-3 flex flex-col justify-between gap-1.5">
        <div className="flex items-center justify-between gap-1">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-white/55 truncate">
            Best Views
          </span>
          <Eye className="w-3.5 h-3.5 text-[#30D158] shrink-0" />
        </div>
        <div className="text-[12px] font-bold text-white leading-tight truncate">
          {viewSideShort}
        </div>
        <div className="text-[10px] text-white/55 leading-snug truncate">
          {viewSideCount} {viewSideCount === 1 ? 'sight' : 'sights'} · {sunGlare.solarEventLabel}
        </div>
      </div>
    </div>
  );
};
