/**
 * High-frequency, React-free flight playback clock & pacing store.
 *
 * Keeping continuous playback progress in a lightweight pub/sub store allows
 * MapLibre / Canvas / SVG overlays to render locked to the display refresh rate
 * (60Hz / 120Hz ProMotion) inside a single rAF frame — eliminating 30fps/60fps
 * beat judder and preventing full-tree React re-renders on every frame.
 */

export type PlaybackSpeedMultiplier = 1 | 2 | 4;

export interface PlaybackFrameEvent {
  flightId: string | null;
  progressPct: number;
  source: 'raf' | 'scrub' | 'snap';
}

type FrameListener = (event: PlaybackFrameEvent) => void;

export function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge0 === edge1) return x < edge0 ? 0 : 1;
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Computes watchable, continuous playback speed (% of route per second).
 * - Full preview completes in ~42-68s at 1x instead of dragging for 3.5+ minutes.
 * - Eases gently through takeoff, final approach, and near scenic landmarks so
 *   views glide smoothly past the window without sudden speed jumps.
 * - Live real-time pace tracks true flight duration.
 */
export function computePlaybackPctPerSec(params: {
  distanceMiles: number;
  durationMinutes: number;
  progressPct: number;
  nearPoiDistancePct: number | null;
  speedMultiplier?: PlaybackSpeedMultiplier;
  isLiveAutoPace?: boolean;
  isAutoPoiPan?: boolean;
  zoomSpeedFactor?: number;
}): number {
  if (params.isLiveAutoPace) {
    return 100 / Math.max(600, (params.durationMinutes || 60) * 60);
  }

  const dist = Math.max(50, params.distanceMiles || 500);
  // Relaxed, scenic 1x end-to-end duration across all route lengths:
  // ~65s (short hop) -> ~80s (medium ~750 mi) -> ~105s (transcon JFK-LAX) -> ~130s (ultra-long-haul)
  // Users can tap 2x / 4x whenever they want a faster overview.
  const targetDurationSec = Math.min(130, Math.max(60, 48 + Math.sqrt(dist) * 1.15));
  const basePctPerSec = 100 / targetDurationSec;

  // Smooth terminal easing (0..10% takeoff climb, 90..100% final approach)
  const pct = Math.max(0, Math.min(100, params.progressPct));
  const takeoffEase = 0.5 + 0.5 * smoothstep(0, 10, pct);
  const landingEase = 0.5 + 0.5 * smoothstep(0, 10, 100 - pct);
  const terminalFactor = Math.min(takeoffEase, landingEase);

  // Smooth POI proximity slow-down within +/- 5.5% of any scenic sight so landmarks never zip by
  let poiFactor = 1.05; // steady glide across open cruise stretches
  if (params.nearPoiDistancePct !== null && Number.isFinite(params.nearPoiDistancePct)) {
    const proximity = 1 - smoothstep(0.6, 5.5, Math.abs(params.nearPoiDistancePct));
    poiFactor = 1.05 - proximity * 0.59; // smoothly dips to ~0.46x at abeam
  }

  const panFactor = params.isAutoPoiPan ? 0.42 : 1;
  const zoomFactor =
    typeof params.zoomSpeedFactor === 'number' && Number.isFinite(params.zoomSpeedFactor)
      ? Math.max(0.75, Math.min(1.15, params.zoomSpeedFactor))
      : 1;
  const userMult = params.speedMultiplier ?? 1;

  return basePctPerSec * terminalFactor * poiFactor * panFactor * zoomFactor * userMult;
}

class FlightPlaybackStore {
  private flightId: string | null = null;
  private progressPct = 0;
  private listeners = new Set<FrameListener>();

  getProgressPct(): number {
    return this.progressPct;
  }

  getFlightId(): string | null {
    return this.flightId;
  }

  setFlightProgress(
    flightId: string | null,
    progressPct: number,
    source: PlaybackFrameEvent['source'] = 'snap'
  ): void {
    const clamped = Math.max(0, Math.min(100, progressPct));
    const changed = this.flightId !== flightId || Math.abs(this.progressPct - clamped) > 1e-6;
    this.flightId = flightId;
    this.progressPct = clamped;
    if (!changed && source === 'raf') return;
    const evt: PlaybackFrameEvent = { flightId, progressPct: clamped, source };
    this.listeners.forEach((fn) => {
      try {
        fn(evt);
      } catch {
        // isolate subscriber errors
      }
    });
  }

  subscribe(listener: FrameListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}

export const flightPlaybackStore = new FlightPlaybackStore();

export interface PoiCalloutCandidate {
  id: string;
  progressPct: number;
  side: 'LEFT' | 'RIGHT' | 'BOTH';
  category: string;
}

/**
 * Interval-crossing POI callout detector used globally across all flights.
 * Unlike narrow point-distance checks (which skip POIs during fast playback or right after takeoff),
 * this checks whether [prevPct, curPct] crossed a POI's trigger window — guaranteeing takeoff
 * landmarks (like Midtown Manhattan off LGA) and mid-route sights always fire reliably.
 */
export function findTriggeredPoiOnStep<T extends PoiCalloutCandidate>(params: {
  pois: T[];
  flightId: string;
  durationMinutes: number;
  prevPct: number;
  curPct: number;
  leadMinutes: number;
  isPreviewPlayback: boolean;
  triggeredKeys: ReadonlySet<string>;
  onlyMySide?: boolean;
  userSide?: 'LEFT' | 'RIGHT' | null;
  auroraAlerts?: boolean;
}): { poi: T; effectiveLeadMin: number } | null {
  const {
    pois,
    flightId,
    durationMinutes,
    prevPct,
    curPct,
    leadMinutes,
    isPreviewPlayback,
    triggeredKeys,
    onlyMySide = false,
    userSide = null,
    auroraAlerts = true,
  } = params;

  if (curPct < prevPct - 0.5 || curPct <= 0.05) return null;

  const rawLeadPct =
    durationMinutes > 0 ? (Math.max(0, leadMinutes) / durationMinutes) * 100 : 2;
  // Cap preview lead to <= 2.4% so short flights (e.g. LGA->MKE, KOA->HNL) call out sights right before passing
  const effectiveLeadPct = isPreviewPlayback
    ? Math.min(2.4, Math.max(0.4, rawLeadPct))
    : Math.min(8, Math.max(0.5, rawLeadPct));

  const sorted = [...pois].sort((a, b) => a.progressPct - b.progressPct);
  for (const poi of sorted) {
    const key = `${flightId}:${poi.id}`;
    if (triggeredKeys.has(key)) continue;
    if (onlyMySide && userSide && poi.side !== 'BOTH' && poi.side !== userSide) continue;
    if (poi.category === 'Aurora' && !auroraAlerts) continue;

    // Allow takeoff landmarks near 0-3.5% to fire immediately after liftoff (0.15%+)
    const triggerPct = Math.max(0.15, poi.progressPct - effectiveLeadPct);
    const crossedTrigger = prevPct <= triggerPct + 0.05 && curPct >= triggerPct;
    const immediateTakeoffMatch =
      prevPct <= 0.6 && curPct >= 0.15 && poi.progressPct <= 3.5 && curPct <= poi.progressPct + 2.0;
    const withinPassingWindow =
      curPct >= triggerPct && curPct <= Math.min(100, poi.progressPct + 1.5);

    if (crossedTrigger || immediateTakeoffMatch || withinPassingWindow) {
      const remainingPct = Math.max(0, poi.progressPct - curPct);
      const effectiveLeadMin =
        durationMinutes > 0 ? Math.round((remainingPct / 100) * durationMinutes) : 0;
      return { poi, effectiveLeadMin };
    }
  }
  return null;
}
