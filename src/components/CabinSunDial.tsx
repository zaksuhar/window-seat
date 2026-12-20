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
  relAngleDeg: number; // 0 = nose, +90 = right, -90 = left, 180 = tail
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

  const sleepSideLabel = sunGlare.isFullNight
    ? 'Either Side (Full Night)'
    : sunGlare.shadeSide === 'LEFT'
    ? 'Left (A)'
    : 'Right (F/K)';
  const sleepSub = sunGlare.isFullNight
    ? 'Dark cabin all flight · minimal glare'
    : `Cooler, shaded cabin (${sunGlare.shadeSide === 'LEFT' ? sunGlare.leftSunPct : sunGlare.rightSunPct}% sun)`;
  const viewSideLabel = recommendedSide === 'LEFT' ? 'Left (A)' : 'Right (F/K)';

  return (
    <div className="ios-glass-card rounded-[20px] p-3.5 space-y-3">
      <div className="flex items-center gap-3.5">
        {/* Top-Down Cabin Sun Compass Dial */}
        <div className="relative w-[88px] h-[88px] shrink-0">
          <svg viewBox="0 0 100 100" className="w-full h-full">
            <circle
              cx="50"
              cy="50"
              r="40"
              fill="rgba(255,255,255,0.03)"
              stroke="rgba(255,255,255,0.12)"
              strokeWidth="1.2"
            />
            <circle
              cx="50"
              cy="50"
              r="26"
              fill="none"
              stroke="rgba(255,255,255,0.06)"
              strokeDasharray="2 3"
              strokeWidth="1"
            />

            {/* Nose / Tail / L / R Labels */}
            <text x="50" y="8" textAnchor="middle" fill="rgba(255,255,255,0.45)" fontSize="6.5" fontWeight="600">
              NOSE
            </text>
            <text x="50" y="97" textAnchor="middle" fill="rgba(255,255,255,0.35)" fontSize="6" fontWeight="600">
              TAIL
            </text>
            <text x="5" y="52.5" textAnchor="middle" fill="rgba(255,255,255,0.45)" fontSize="6.5" fontWeight="700">
              L
            </text>
            <text x="95" y="52.5" textAnchor="middle" fill="rgba(255,255,255,0.45)" fontSize="6.5" fontWeight="700">
              R
            </text>

            {/* Sun Path Dots Around Cabin */}
            {samples.map((s, idx) => {
              const rad = ((s.relAngleDeg - 90) * Math.PI) / 180;
              const radius = 33;
              const cx = 50 + Math.cos(rad) * radius;
              const cy = 50 + Math.sin(rad) * radius;
              const isDay = s.phase === 'day';
              const isTwilight = s.phase === 'twilight';
              return (
                <circle
                  key={idx}
                  cx={cx}
                  cy={cy}
                  r={isDay ? 2.6 : isTwilight ? 2.4 : 1.7}
                  fill={isDay ? '#FACC15' : isTwilight ? '#FF9F0A' : 'none'}
                  stroke={isDay ? '#FDE047' : isTwilight ? '#FF9F0A' : 'rgba(255,255,255,0.28)'}
                  strokeWidth={isDay || isTwilight ? 0.6 : 0.9}
                  opacity={isDay ? 0.95 : isTwilight ? 0.9 : 0.65}
                />
              );
            })}

            {/* Center Nose-Up Airplane Silhouette */}
            <path
              d="M50 36 L52.2 46 L62 51 L62 53.5 L52 51.5 L51.6 58.5 L55.5 61 L55.5 63 L50 61.5 L44.5 63 L44.5 61 L48.4 58.5 L48 51.5 L38 53.5 L38 51 L47.8 46 Z"
              fill="rgba(255,255,255,0.88)"
            />
          </svg>
        </div>

        {/* Best Side to Sleep vs. Best Side for Views */}
        <div className="flex-1 min-w-0 space-y-2">
          <div className="flex items-start gap-2">
            <Moon className="w-3.5 h-3.5 text-[#A5B4FC] shrink-0 mt-0.5" />
            <div className="min-w-0">
              <div className="text-[11px] font-bold text-white leading-tight">
                Best to Sleep · {sleepSideLabel}
              </div>
              <div className="text-[10.5px] text-white/55 leading-snug mt-0.5">
                {sleepSub}
              </div>
            </div>
          </div>

          <div className="flex items-start gap-2">
            <Eye className="w-3.5 h-3.5 text-[#30D158] shrink-0 mt-0.5" />
            <div className="min-w-0">
              <div className="text-[11px] font-bold text-white leading-tight">
                Best for Views · {viewSideLabel}
              </div>
              <div className="text-[10.5px] text-white/55 leading-snug mt-0.5">
                {flight.pois.length} landmarks · {sunGlare.solarEventLabel}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Daylight / Twilight / Dark Flight Lighting Strip */}
      {samples.length > 0 && (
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
                      : '#27272A',
                }}
              />
            ))}
          </div>
          <div className="flex items-center justify-between text-[9.5px] text-white/45 font-medium">
            <span>Takeoff</span>
            <div className="flex items-center gap-2.5">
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
      )}
    </div>
  );
};
