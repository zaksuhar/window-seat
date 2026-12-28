import React, { useMemo } from 'react';
import { Eye, AlertTriangle } from 'lucide-react';
import type { FlightRecord } from '../types/flight';
import { getAircraftWindowLetters } from '../utils/flightDisplay';
import { buildFlightTrackCoords, computeBearingDeg, getPlanePosition } from '../utils/flightTrack';
import { computeMoonPosition } from '../utils/celestial';
import {
  computeSunAzimuthDeg,
  computeSunElevationDeg,
  getCrossingTimestampMs,
  type RouteSunGlareReport,
} from '../utils/visibility';

interface CabinSunDialProps {
  flight: FlightRecord;
  flightProgressPct: number;
  sunGlare: RouteSunGlareReport;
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

  // Live current sun & moon positions on the dial for the current flightProgressPct
  const currentCelestial = useMemo(() => {
    if (trackCoords.length < 2) return null;
    const { pos, nextPos } = getPlanePosition(trackCoords, flightProgressPct);
    const heading = computeBearingDeg(pos, nextPos);
    const ts = getCrossingTimestampMs(flight, flightProgressPct);
    const elev = computeSunElevationDeg(pos[1], pos[0], ts);
    const az = computeSunAzimuthDeg(pos[1], pos[0], ts);
    let rel = ((az - heading + 540) % 360) - 180;
    if (rel < -180) rel += 360;
    const rad = ((rel - 90) * Math.PI) / 180;

    const moonPos = computeMoonPosition(pos[1], pos[0], ts);
    let moonRel = ((moonPos.azimuthDeg - heading + 540) % 360) - 180;
    if (moonRel < -180) moonRel += 360;
    const moonRad = ((moonRel - 90) * Math.PI) / 180;

    return {
      sun: {
        cx: 50 + Math.cos(rad) * 33,
        cy: 50 + Math.sin(rad) * 33,
        elev,
        isSunRight: rel >= 0,
      },
      moon: {
        cx: 50 + Math.cos(moonRad) * 33,
        cy: 50 + Math.sin(moonRad) * 33,
        elev: moonPos.elevationDeg,
        illuminationPct: moonPos.illuminationPct,
        phaseName: moonPos.phaseName,
        isMoonRight: moonRel >= 0,
      },
    };
  }, [flight, trackCoords, flightProgressPct]);
  const currentSun = currentCelestial?.sun ?? null;
  const currentMoon = currentCelestial?.moon ?? null;

  const windowLetters = useMemo(() => getAircraftWindowLetters(flight), [flight]);
  const sleepSideShort = sunGlare.isFullNight
    ? 'Either Side'
    : sunGlare.shadeSide === 'LEFT'
    ? `Left (${windowLetters.left})`
    : `Right (${windowLetters.right})`;
  const sleepSub = sunGlare.isFullNight
    ? 'Full night · 0% glare'
    : `${sunGlare.shadeSide === 'LEFT' ? sunGlare.leftSunPct : sunGlare.rightSunPct}% sun · cooler`;
  const viewSideShort =
    recommendedSide === 'LEFT'
      ? `Left (${windowLetters.left})`
      : `Right (${windowLetters.right})`;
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
          {/* Enlarged Animated Nose-Up Cabin Sun & Moon Compass */}
          <div className="w-[82px] h-[82px] shrink-0">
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

              {/* Sun arc dots across daylight/twilight portions ONLY (hidden on full-night flights!) */}
              {!sunGlare.isFullNight &&
                samples.map((s, idx) => {
                  if (s.phase === 'night') return null;
                  const rad = ((s.relAngleDeg - 90) * Math.PI) / 180;
                  const cx = 50 + Math.cos(rad) * 33;
                  const cy = 50 + Math.sin(rad) * 33;
                  const isDay = s.phase === 'day';
                  return (
                    <circle
                      key={idx}
                      cx={cx}
                      cy={cy}
                      r={isDay ? 2.1 : 1.9}
                      fill={isDay ? 'rgba(250,204,21,0.52)' : 'rgba(255,159,10,0.58)'}
                      stroke={isDay ? 'rgba(253,224,71,0.62)' : 'rgba(255,159,10,0.58)'}
                      strokeWidth="0.8"
                    />
                  );
                })}

              {/* Live Moving Moon Crescent Marker (when above horizon) */}
              {currentMoon && currentMoon.elev > -2 && currentMoon.illuminationPct >= 8 && (
                <g opacity={currentSun && currentSun.elev > 8 ? 0.55 : 0.98}>
                  <circle
                    cx={currentMoon.cx}
                    cy={currentMoon.cy}
                    r="7.4"
                    fill="rgba(165,180,252,0.22)"
                  />
                  <g transform={`translate(${currentMoon.cx.toFixed(1)}, ${currentMoon.cy.toFixed(1)})`}>
                    <path
                      d="M 1.2 -4.4 A 4.4 4.4 0 1 0 1.2 4.4 A 3.4 3.4 0 1 1 1.2 -4.4 Z"
                      fill="#E0E7FF"
                      stroke="#FFFFFF"
                      strokeWidth="0.55"
                    />
                  </g>
                </g>
              )}

              {/* Live Moving Current Sun Position Marker (ONLY rendered when sun is above/near horizon — never on night flights!) */}
              {!sunGlare.isFullNight && currentSun && currentSun.elev > -2 && (
                <g>
                  <circle
                    cx={currentSun.cx}
                    cy={currentSun.cy}
                    r="8.2"
                    fill="rgba(250,204,21,0.28)"
                  />
                  <circle
                    cx={currentSun.cx}
                    cy={currentSun.cy}
                    r="4.8"
                    fill={currentSun.elev > 4 ? '#FACC15' : '#FF9F0A'}
                    stroke="#FFFFFF"
                    strokeWidth="1.15"
                  />
                </g>
              )}

              {/* Center Nose-Up Airplane Silhouette */}
              <path
                d="M50 33 L52.6 44.5 L64 50.5 L64 53.3 L52.2 51.1 L51.8 59.5 L56.8 62.2 L56.8 64.5 L50 62.8 L43.2 64.5 L43.2 62.2 L48.2 59.5 L47.8 51.1 L36 53.3 L36 50.5 L47.4 44.5 Z"
                fill="rgba(255,255,255,0.92)"
              />
            </svg>
          </div>

          <div className="min-w-0 flex-1 space-y-1">
            <div className="text-[10.5px] font-bold uppercase tracking-wider text-white/55">
              {sunGlare.isFullNight ? 'Night Sky & Moon Compass' : 'Cabin Sun & Moon Path'}
            </div>
            <div className="text-[12.5px] font-semibold text-white whitespace-nowrap">
              {singleLineSunHeadline}
            </div>
            <div className="text-[10.5px] text-white/55 leading-snug">
              {currentSun && currentSun.elev > -4
                ? `Sun on ${currentSun.isSunRight ? 'Right' : 'Left'} (${Math.round(currentSun.elev)}°)${
                    currentMoon && currentMoon.elev > 2 && currentMoon.illuminationPct >= 20
                      ? ` · Moon on ${currentMoon.isMoonRight ? 'Right' : 'Left'}`
                      : ''
                  }`
                : currentMoon && currentMoon.elev > 0 && currentMoon.illuminationPct >= 15
                ? `${currentMoon.phaseName} on ${currentMoon.isMoonRight ? 'Right' : 'Left'} · ${currentMoon.illuminationPct}% lit`
                : 'Night sky · ideal for city lights & stars'}
            </div>
          </div>
        </div>

        {/* Draggable Day / Twilight / Night Strip — Smooth Color-Coded Sky Bands + Draggable White Dot! */}
        <div className="space-y-1">
          <div className="relative isolate flex items-center h-6">
            {(() => {
              const phaseColor = (p: SunSample['phase']) =>
                p === 'day' ? '#38BDF8' : p === 'twilight' ? '#FF9F0A' : '#4F46E5';
              const isAllNight = samples.length > 0 && samples.every((s) => s.phase === 'night');
              const bgGradient =
                samples.length >= 2
                  ? isAllNight
                    ? 'linear-gradient(90deg, #3730A3 0%, #4F46E5 50%, #3730A3 100%)'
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
