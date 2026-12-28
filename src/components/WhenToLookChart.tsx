import React, { useEffect, useMemo, useRef } from 'react';
import type { FlightRecord } from '../types/flight';
import { flightPlaybackStore } from '../utils/flightPlaybackStore';
import { buildWhenToLookChartData } from '../utils/whenToLookData';

interface WhenToLookChartProps {
  flight: FlightRecord;
  flightProgressPct: number;
  onChangeProgress: (pct: number) => void;
}

const CHART_W = 320;
const CHART_H = 88;
const MID_Y = CHART_H / 2;
const MAX_AMP = 36;

function buildAreaPath(
  samples: Array<{ progressPct: number; value: number }>,
  direction: -1 | 1
): string {
  if (samples.length < 2) return '';
  const pts = samples.map((s) => {
    const x = (s.progressPct / 100) * CHART_W;
    const y = MID_Y + direction * Math.max(0, Math.min(1, s.value)) * MAX_AMP;
    return [x, y] as const;
  });
  const topCmds = pts
    .map(([x, y], idx) => `${idx === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`)
    .join(' ');
  return `${topCmds} L${CHART_W},${MID_Y} L0,${MID_Y} Z`;
}

export const WhenToLookChart: React.FC<WhenToLookChartProps> = ({
  flight,
  flightProgressPct,
  onChangeProgress,
}) => {
  const data = useMemo(() => buildWhenToLookChartData(flight, 48), [flight]);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const playheadRef = useRef<SVGLineElement | null>(null);
  const draggingRef = useRef(false);

  // Sync playhead smoothly at 60/120fps during playback without React re-renders
  useEffect(() => {
    return flightPlaybackStore.subscribe((evt) => {
      if (evt.flightId !== flight.id || !playheadRef.current) return;
      const x = (Math.max(0, Math.min(100, evt.progressPct)) / 100) * CHART_W;
      playheadRef.current.setAttribute('x1', x.toFixed(1));
      playheadRef.current.setAttribute('x2', x.toFixed(1));
    });
  }, [flight.id]);

  const leftAreaPath = useMemo(
    () =>
      buildAreaPath(
        data.samples.map((s) => ({ progressPct: s.progressPct, value: s.leftStrength })),
        -1
      ),
    [data.samples]
  );

  const rightAreaPath = useMemo(
    () =>
      buildAreaPath(
        data.samples.map((s) => ({ progressPct: s.progressPct, value: s.rightStrength })),
        1
      ),
    [data.samples]
  );

  // Contiguous sun-side thin yellow line segments (top edge for LEFT sun, bottom edge for RIGHT sun)
  const sunSegments = useMemo(() => {
    const segs: Array<{ side: 'LEFT' | 'RIGHT'; x1: number; x2: number }> = [];
    const n = data.samples.length;
    const stepW = CHART_W / Math.max(1, n - 1);
    let cur: { side: 'LEFT' | 'RIGHT'; x1: number; x2: number } | null = null;
    for (let i = 0; i < n; i++) {
      const side = data.samples[i].sunSide;
      const x = (data.samples[i].progressPct / 100) * CHART_W;
      if (side) {
        if (cur && cur.side === side) {
          cur.x2 = Math.min(CHART_W, x + stepW * 0.5);
        } else {
          if (cur) segs.push(cur);
          cur = {
            side,
            x1: Math.max(0, x - stepW * 0.5),
            x2: Math.min(CHART_W, x + stepW * 0.5),
          };
        }
      } else if (cur) {
        segs.push(cur);
        cur = null;
      }
    }
    if (cur) segs.push(cur);
    return segs;
  }, [data.samples]);

  // Background day / twilight / night rectangles
  const lightingRects = useMemo(() => {
    const rects: Array<{ lighting: 'day' | 'twilight' | 'night'; x: number; w: number }> = [];
    const n = data.samples.length;
    const binW = CHART_W / n;
    for (let i = 0; i < n; i++) {
      const lighting = data.samples[i].lighting;
      const prev = rects[rects.length - 1];
      if (prev && prev.lighting === lighting) {
        prev.w += binW;
      } else {
        rects.push({ lighting, x: i * binW, w: binW + 0.5 });
      }
    }
    return rects;
  }, [data.samples]);

  const scrubFromClientX = (clientX: number) => {
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0) return;
    const pct = Math.max(0, Math.min(100, ((clientX - rect.left) / rect.width) * 100));
    onChangeProgress(pct);
  };

  const playheadX = (Math.max(0, Math.min(100, flightProgressPct)) / 100) * CHART_W;

  return (
    <div className="ios-glass-card rounded-[20px] p-3.5 space-y-2.5">
      <div className="space-y-0.5">
        <div className="text-[12.5px] font-bold text-white leading-tight">When to look</div>
        <button
          type="button"
          onClick={() => onChangeProgress(data.bestMomentProgressPct)}
          className="text-left text-[11px] text-white/65 hover:text-white transition leading-snug cursor-pointer"
          title="Jump to best moment"
        >
          Best moment: <span className="text-white/85 font-medium">{data.bestMomentTitle}</span>
        </button>
      </div>

      <div
        role="slider"
        tabIndex={0}
        aria-label={data.ariaDescription}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(flightProgressPct)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') {
            e.preventDefault();
            onChangeProgress(Math.min(100, flightProgressPct + 3));
          } else if (e.key === 'ArrowLeft') {
            e.preventDefault();
            onChangeProgress(Math.max(0, flightProgressPct - 3));
          }
        }}
        className="relative rounded-xl overflow-hidden border border-white/[0.08] touch-none select-none cursor-ew-resize"
      >
        <svg
          ref={svgRef}
          viewBox={`0 0 ${CHART_W} ${CHART_H}`}
          preserveAspectRatio="none"
          className="w-full h-[84px] block"
          onPointerDown={(e) => {
            draggingRef.current = true;
            e.currentTarget.setPointerCapture(e.pointerId);
            scrubFromClientX(e.clientX);
          }}
          onPointerMove={(e) => {
            if (!draggingRef.current) return;
            scrubFromClientX(e.clientX);
          }}
          onPointerUp={(e) => {
            draggingRef.current = false;
            try {
              e.currentTarget.releasePointerCapture(e.pointerId);
            } catch {
              // ignore
            }
          }}
          onPointerCancel={() => {
            draggingRef.current = false;
          }}
        >
          {/* Day / Twilight / Night background bands */}
          {lightingRects.map((r, idx) => (
            <rect
              key={`band-${idx}`}
              x={r.x.toFixed(1)}
              y={0}
              width={r.w.toFixed(1)}
              height={CHART_H}
              fill={
                r.lighting === 'day'
                  ? 'rgba(56, 189, 248, 0.14)'
                  : r.lighting === 'twilight'
                  ? 'rgba(251, 146, 60, 0.22)'
                  : 'rgba(11, 18, 36, 0.92)'
              }
            />
          ))}

          {/* Left view strength above center line */}
          {leftAreaPath && <path d={leftAreaPath} fill="#38BDF8" fillOpacity={0.82} />}

          {/* Right view strength below center line */}
          {rightAreaPath && <path d={rightAreaPath} fill="#FF9F0A" fillOpacity={0.84} />}

          {/* Center horizontal axis */}
          <line
            x1={0}
            y1={MID_Y}
            x2={CHART_W}
            y2={MID_Y}
            stroke="rgba(255,255,255,0.24)"
            strokeWidth={1}
          />

          {/* Thin yellow line indicating which side of the cabin the sun is on */}
          {sunSegments.map((seg, idx) => {
            const y = seg.side === 'LEFT' ? 3 : CHART_H - 3;
            return (
              <line
                key={`sun-${idx}`}
                x1={seg.x1.toFixed(1)}
                y1={y}
                x2={seg.x2.toFixed(1)}
                y2={y}
                stroke="#FACC15"
                strokeWidth={2}
                strokeLinecap="round"
              />
            );
          })}

          {/* Crisp interactive playhead */}
          <line
            ref={playheadRef}
            x1={playheadX.toFixed(1)}
            y1={0}
            x2={playheadX.toFixed(1)}
            y2={CHART_H}
            stroke="#FFFFFF"
            strokeWidth={1.6}
            strokeOpacity={0.95}
          />
        </svg>
      </div>

      {/* Clean legend + local time span */}
      <div className="flex items-center justify-between gap-2 text-[10.5px] text-white/60">
        <div className="flex items-center gap-2.5 flex-wrap">
          <span className="inline-flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-[#38BDF8]" />
            <span>Left</span>
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-[#FF9F0A]" />
            <span>Right</span>
          </span>
          {sunSegments.length > 0 && (
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-[2px] rounded-full bg-[#FACC15]" />
              <span>Sun on that side</span>
            </span>
          )}
        </div>
        <span className="font-mono-tabular text-white/55 whitespace-nowrap shrink-0">
          {flight.departureLocalLabel} – {flight.arrivalLocalLabel}
        </span>
      </div>
    </div>
  );
};
