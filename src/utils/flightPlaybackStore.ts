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
  // Target watchable end-to-end duration: ~40s (short hop) to ~68s (ultra-long-haul)
  const targetDurationSec = Math.min(68, Math.max(38, 34 + Math.sqrt(dist) * 0.36));
  const basePctPerSec = 100 / targetDurationSec;

  // Smooth terminal easing (0..8% takeoff climb, 92..100% final approach)
  const pct = Math.max(0, Math.min(100, params.progressPct));
  const takeoffEase = 0.58 + 0.42 * smoothstep(0, 9, pct);
  const landingEase = 0.58 + 0.42 * smoothstep(0, 9, 100 - pct);
  const terminalFactor = Math.min(takeoffEase, landingEase);

  // Smooth POI proximity slow-down within +/- 4.5% of any scenic sight
  let poiFactor = 1.08; // slightly brisker glide across open cruise stretches
  if (params.nearPoiDistancePct !== null && Number.isFinite(params.nearPoiDistancePct)) {
    const proximity = 1 - smoothstep(0.5, 4.5, Math.abs(params.nearPoiDistancePct));
    poiFactor = 1.08 - proximity * 0.46; // smoothly dips to ~0.62x at abeam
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
