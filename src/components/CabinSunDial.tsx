import React, { useMemo } from 'react';
import { Eye, AlertTriangle } from 'lucide-react';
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
  flightProgressPct: number;
  sunGlare: RouteSunGlareSummary;
  recommendedSide: 'LEFT' | 'RIGHT';
  onChangeProgress?: (pct: number) => void;
}

interface SunSample {
  progressPct: number;
  relAngleDeg: number;
  elevationDeg: number;
  phase: 'day' | 'twilight' | 'night';
}

export const CabinSunDial: React.FC<CabinSunDialProps> = ({
  flight,
  flightProgressPct,
  sunGlare,
  recommendedSide,
  onChangeProgress,
}) => {
  const trackCoords = useMemo(() => buildFlightTrackCoords(flight), [flight]);

  const samples = useMemo<SunSample[]>(() => {
    if (trackCoords.length < 2) return [];
    const out: SunSample[] = [];
    const steps = 16;
    for (let i = 0; i <= steps; i++) {
      const pct = (i / steps) * 100;
      const { pos, nextPos } = getPlanePosition(trackCoords, pct);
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
  }, [flight, trackCoords]);

  // Live current sun position on the dial for the current flightProgressPct
  const currentSun = useMemo(() => {
    if (trackCoords.length < 2) return null;
    const { pos, nextPos } = getPlanePosition(trackCoords, flightProgressPct);
    const heading = computeBearingDeg(pos, nextPos);
    const ts = getCrossingTimestampMs(flight, flightProgressPct);
    const elev = computeSunElevationDeg(pos[1], pos[0], ts);
    const az = computeSunAzimuthDeg(pos[1], pos[0], ts);
    let rel = ((az - heading + 540) % 360) - 180;
    if (rel < -180) rel += 360;
    const rad = ((rel - 90) * Math.PI) / 180;
    return {
      cx: 50 + Math.cos(rad) * 32,
      cy: 50 + Math.sin(rad) * 32,
      elev,
      isSunRight: rel >= 0,
    };
  }, [flight, trackCoords, flightProgressPct]);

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
  const isWidebody =
    flight.aircraftCode?.startsWith('B78') ||
    flight.aircraftCode?.startsWith('B77') ||
    flight.aircraftCode?.startsWith('A35') ||
    flight.aircraftCode?.startsWith('A33');
  const avoidWingRows = isWidebody ? 'Rows 15–29' : 'Rows 11–21';

  const singleLineSunHeadline = sunGlare.isFullNight
    ? 'Full Night · Zero cabin glare'
    : `${sunGlare.solarEventLabel} · Shade on ${sunGlare.shadeSide === 'LEFT' ? 'Left' : 'Right'}`;

  return (
    <div className="space-y-2">
      {/* Full-Width Live Moving Cabin Sun Path Card (Top of Sun & Sky Details, Single-Line Text) */}
      <div className="ios-glass-card rounded-[20px] p-3.5 space-y-2.5">
        <div className="flex items-center gap-3.5">
          {/* Animated Nose-Up Cabin Sun Compass */}
          <div className="w-[68px] h-[68px] shrink-0">
            <svg viewBox="0 0 100 100" className="w-full h-full">
              {/* Subtle warm sunny vs cool shaded hemisphere tint */}
              {currentSun && currentSun.elev > -4 && (
                <path
                  d={
                    currentSun.isSunRight
                      ? 'M50 10 A40 40 0 0 1 50 90 Z'
                      : 'M50 10 A40 40 0 0 0 50 90 Z'
                  }
                  fill="rgba(250, 204, 21, 0.08)"
                />
              )}
              <circle
                cx="50"
                cy="50"
                r="40"
                fill="rgba(255,255,255,0.025)"
                stroke="rgba(255,255,255,0.14)"
                strokeWidth="1.3"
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

              {/* Sun arc dots across full flight */}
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
                    r={isDay ? 2.2 : isTwilight ? 2 : 1.5}
                    fill={isDay ? 'rgba(250,204,21,0.55)' : isTwilight ? 'rgba(255,159,10,0.6)' : 'none'}
                    stroke={isDay ? 'rgba(253,224,71,0.65)' : isTwilight ? 'rgba(255,159,10,0.6)' : 'rgba(255,255,255,0.22)'}
                    strokeWidth="0.8"
                  />
                );
              })}

              {/* Live Moving Current Sun Position Marker */}
              {currentSun && (
                <g>
                  <circle
                    cx={currentSun.cx}
                    cy={currentSun.cy}
                    r="6.2"
                    fill={currentSun.elev > -6 ? 'rgba(250,204,21,0.26)' : 'rgba(165,180,252,0.22)'}
                  />
                  <circle
                    cx={currentSun.cx}
                    cy={currentSun.cy}
                    r="3.6"
                    fill={currentSun.elev > 6 ? '#FACC15' : currentSun.elev >= -6 ? '#FF9F0A' : '#A5B4FC'}
                    stroke="#FFFFFF"
                    strokeWidth="1"
                  />
                </g>
              )}

              {/* Center Nose-Up Airplane Silhouette */}
              <path
                d="M50 35 L52.3 45.5 L62.5 51 L62.5 53.5 L52 51.5 L51.6 59 L56 61.5 L56 63.5 L50 62 L44 63.5 L44 61.5 L48.4 59 L48 51.5 L37.5 53.5 L37.5 51 L47.7 45.5 Z"
                fill="rgba(255,255,255,0.9)"
              />
            </svg>
          </div>

          <div className="min-w-0 flex-1 space-y-1">
            <div className="text-[10.5px] font-bold uppercase tracking-wider text-white/55">
              Cabin Sun Path
            </div>
            <div className="text-[12.5px] font-semibold text-white whitespace-nowrap">
              {singleLineSunHeadline}
            </div>
            <div className="text-[10.5px] text-white/50">
              {currentSun && currentSun.elev > -4
                ? `Sun currently on ${currentSun.isSunRight ? 'Right' : 'Left'} · ${Math.round(currentSun.elev)}° elev`
                : 'Night sky · ideal for city lights & stars'}
            </div>
          </div>
        </div>

        {/* Draggable Day / Twilight / Night Strip — Smooth Color-Coded Sky Bands + Draggable White Dot! */}
        <div className="space-y-1">
          <div className="relative isolate flex items-center h-6">
            {(() => {
              const phaseColor = (p: SunSample['phase']) =>
                p === 'day' ? '#38BDF8' : p === 'twilight' ? '#FF9F0A' : '#1E293B';
              const isAllNight = samples.length > 0 && samples.every((s) => s.phase === 'night');
              const bgGradient =
                samples.length >= 2
                  ? isAllNight
                    ? 'linear-gradient(90deg, #1E1B4B 0%, #312E81 50%, #1E1B4B 100%)'
                    : `linear-gradient(90deg, ${samples
                        .map((s) => `${phaseColor(s.phase)} ${s.progressPct.toFixed(1)}%`)
                        .join(', ')})`
                  : '#1E293B';
              return (
                <div
                  className="absolute left-0 right-0 h-2 rounded-full overflow-hidden pointer-events-none ring-1 ring-white/10"
                  style={{ background: bgGradient }}
                />
              );
            })()}
            {onChangeProgress ? (
              <input
                type="range"
                min={0}
                max={100}
                step="any"
                value={flightProgressPct}
                onChange={(e) => onChangeProgress(Number(e.target.value))}
                aria-label="Scrub cabin sun path"
                title="Drag to watch the sun angle move across the cabin"
                className="scenic-ombre-slider relative z-20 w-full cursor-pointer"
              />
            ) : (
              <span
                style={{ left: `${Math.max(2, Math.min(98, flightProgressPct))}%` }}
                className="pointer-events-none absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-4 h-4 rounded-full bg-white shadow-[0_1px_6px_rgba(0,0,0,0.65)] transition-[left] duration-75"
              />
            )}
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
                <span className="w-1.5 h-1.5 rounded-full bg-[#4338CA]" />
                {samples.length > 0 && samples.every((s) => s.phase === 'night') ? 'All Night' : 'Night'}
              </span>
            </div>
            <span>Landing</span>
          </div>
        </div>
      </div>

      {/* 3 Equal-Size Boxes Underneath: Sleep · Views · Avoid (Over-the-Wing Rows) */}
      <div className="grid grid-cols-3 gap-2 items-stretch min-w-0">
        <div className="ios-glass-card rounded-[18px] p-3 flex flex-col justify-between gap-1.5 h-full">
          <div className="flex items-center justify-between gap-1">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-white/55">
              Sleep
            </span>
            <span
              className="text-[10px] font-bold tracking-tight text-white/55 leading-none select-none shrink-0"
              aria-hidden="true"
            >
              zZz
            </span>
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
            <Eye className="w-3.5 h-3.5 text-white/55 shrink-0" />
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
              Avoid
            </span>
            <AlertTriangle className="w-3.5 h-3.5 text-white/55 shrink-0" />
          </div>
          <div className="text-[12px] font-bold text-white leading-tight font-mono-tabular">
            {avoidWingRows}
          </div>
          <div className="text-[10px] text-white/55 leading-snug">
            Over the wing
          </div>
        </div>
      </div>
    </div>
  );
};
