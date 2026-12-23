import React, { useCallback, useMemo, useState } from 'react';
import { Check, Download, Image as ImageIcon, Link2, MessageCircle, Redo2, X } from 'lucide-react';
import type { FlightRecord, ScenicPOI } from '../types/flight';
import { estimateFlightAltitude } from '../utils/altitude';
import { getBestWindowLetterForAircraft } from '../utils/flightDisplay';
import { WindowSeatLogo } from './WindowSeatLogo';

interface RealShareModalProps {
  flight: FlightRecord;
  spotlightPoi?: ScenicPOI | null;
  onClose: () => void;
}

function formatDurationShort(totalMinutes: number): string {
  const m = Math.max(1, Math.round(totalMinutes));
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return rem === 0 ? `${h}h` : `${h}h ${rem}m`;
}

function toHashtag(raw: string): string {
  const base = raw
    .split(/\s*[&–—/(·,]\s*/)[0]
    .replace(/[^a-zA-Z0-9]/g, '')
    .toLowerCase();
  return base ? `#${base.slice(0, 18)}` : '#windowseat';
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

export const RealShareModal: React.FC<RealShareModalProps> = ({
  flight,
  spotlightPoi = null,
  onClose,
}) => {
  const [statusBadge, setStatusBadge] = useState<'saved' | 'copied-img' | 'copied-link' | null>(null);
  const [busy, setBusy] = useState(false);

  const recommendedSide = flight.aiOverview.recommendedSide;
  const bestLetter = getBestWindowLetterForAircraft(flight.aircraftType, recommendedSide);
  const winningRating =
    recommendedSide === 'LEFT' ? flight.aiOverview.leftRating : flight.aiOverview.rightRating;
  const otherRating =
    recommendedSide === 'LEFT' ? flight.aiOverview.rightRating : flight.aiOverview.leftRating;

  const shareUrl = useMemo(() => {
    if (typeof window === 'undefined') return 'https://zaksuhar.github.io/window-seat/';
    const u = new URL(window.location.origin + window.location.pathname);
    u.searchParams.set('from', flight.origin.iata);
    u.searchParams.set('to', flight.destination.iata);
    if (flight.seat?.code) {
      u.searchParams.set('seat', flight.seat.code);
    }
    if (spotlightPoi) {
      u.searchParams.set('poi', spotlightPoi.name.split(/\s*[&–—/(]\s*/)[0].trim());
    }
    return u.toString();
  }, [flight, spotlightPoi]);

  const topWinningPois = useMemo(() => {
    const matching = flight.pois.filter(
      (p) => p.side === recommendedSide || p.side === 'BOTH'
    );
    const pool = matching.length > 0 ? matching : flight.pois;
    return pool.slice(0, 3);
  }, [flight.pois, recommendedSide]);

  const hashtags = useMemo(() => {
    const tags: string[] = [
      spotlightPoi
        ? spotlightPoi.side === 'LEFT'
          ? '#leftwindow'
          : spotlightPoi.side === 'RIGHT'
          ? '#rightwindow'
          : '#bothwindows'
        : recommendedSide === 'LEFT'
        ? '#leftwindow'
        : '#rightwindow',
      `#${flight.origin.iata.toLowerCase()}to${flight.destination.iata.toLowerCase()}`,
    ];
    if (spotlightPoi) {
      tags.push(toHashtag(spotlightPoi.name));
    }
    for (const p of topWinningPois) {
      const t = toHashtag(p.name);
      if (!tags.includes(t) && tags.length < 4) tags.push(t);
    }
    return tags.slice(0, 4);
  }, [flight, recommendedSide, spotlightPoi, topWinningPois]);

  const headline = useMemo(() => {
    if (spotlightPoi) {
      return spotlightPoi.name;
    }
    if (flight.seat?.confirmedBeforeTakeoff) {
      return `Seat ${flight.seat.code} · ${flight.seat.side === 'LEFT' ? 'Left' : 'Right'} Window`;
    }
    return `Sit ${recommendedSide === 'LEFT' ? 'Left' : 'Right'} (Window ${bestLetter})`;
  }, [bestLetter, flight.seat, recommendedSide, spotlightPoi]);

  const subheadline = useMemo(() => {
    if (spotlightPoi) {
      const alt = estimateFlightAltitude(flight, spotlightPoi.progressPct).formattedFt;
      const sideText =
        spotlightPoi.side === 'BOTH'
          ? 'Both Windows'
          : `${spotlightPoi.side === 'LEFT' ? 'Left' : 'Right'} Window`;
      return `${sideText} · ${formatDurationShort(spotlightPoi.etaMinutes)} into flight · ${alt}`;
    }
    return `${flight.origin.city} (${flight.origin.iata}) → ${flight.destination.city} (${flight.destination.iata})`;
  }, [flight, spotlightPoi]);

  const bulletOne = useMemo(() => {
    if (spotlightPoi) {
      return spotlightPoi.summary;
    }
    const names = topWinningPois
      .map((p) => p.name.split(/\s*[&–—/(]\s*/)[0].trim())
      .filter(Boolean);
    return names.length > 0
      ? `Top views: ${names.join(', ')}`
      : `${flight.pois.length} curated aerial landmarks along corridor`;
  }, [flight.pois.length, spotlightPoi, topWinningPois]);

  const bulletTwo = useMemo(() => {
    const cruiseLabel = `${Math.round((flight.cruiseAltitudeFt || 35000) / 1000)}k ft cruise`;
    return `${formatDurationShort(flight.durationMinutes)} · ${flight.distanceMiles.toLocaleString()} mi · ${cruiseLabel} · ${flight.pois.length} sights`;
  }, [flight]);

  const shareText = useMemo(() => {
    if (spotlightPoi) {
      return `${spotlightPoi.name} from the ${
        spotlightPoi.side === 'BOTH' ? 'window' : `${spotlightPoi.side.toLowerCase()} window`
      } on ${flight.origin.iata} → ${flight.destination.iata} (${winningRating.toFixed(1)}/10 on Window Seat)`;
    }
    return `${flight.origin.iata} → ${flight.destination.iata}: Sit on the ${
      recommendedSide === 'LEFT' ? 'Left' : 'Right'
    } Window (${bestLetter}) — ${winningRating.toFixed(1)}/10 scenic score on Window Seat`;
  }, [bestLetter, flight, recommendedSide, spotlightPoi, winningRating]);

  const flashBadge = (kind: 'saved' | 'copied-img' | 'copied-link') => {
    setStatusBadge(kind);
    window.setTimeout(() => {
      setStatusBadge((curr) => (curr === kind ? null : curr));
    }, 2200);
  };

  /**
   * Renders a crisp 1080x660 2x Retina dark aviation card PNG matching the Real App (@realapp) card aesthetic.
   */
  const renderCardBlob = useCallback(async (): Promise<Blob | null> => {
    const W = 1080;
    const H = 660;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    // Outer pitch-dark card background
    const bgGrad = ctx.createLinearGradient(0, 0, W, H);
    bgGrad.addColorStop(0, '#0B0E15');
    bgGrad.addColorStop(0.55, '#080A0F');
    bgGrad.addColorStop(1, '#0D121C');
    drawRoundedRect(ctx, 0, 0, W, H, 44);
    ctx.fillStyle = bgGrad;
    ctx.fill();

    // Subtle ambient radial glow in winning window color
    const accentHex =
      (spotlightPoi?.side ?? recommendedSide) === 'RIGHT'
        ? 'rgba(255, 159, 10, 0.14)'
        : (spotlightPoi?.side ?? recommendedSide) === 'LEFT'
        ? 'rgba(56, 189, 248, 0.15)'
        : 'rgba(52, 211, 153, 0.14)';
    const radGlow = ctx.createRadialGradient(W * 0.82, H * 0.18, 20, W * 0.82, H * 0.18, 420);
    radGlow.addColorStop(0, accentHex);
    radGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = radGlow;
    ctx.fillRect(0, 0, W, H);

    // Subtle card border
    drawRoundedRect(ctx, 2, 2, W - 4, H - 4, 42);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = 3;
    ctx.stroke();

    const fontStack = '-apple-system, BlinkMacSystemFont, "SF Pro Display", "Inter", sans-serif';

    // Top metadata row (Route pill + score on right)
    ctx.fillStyle = '#34D399';
    ctx.beginPath();
    ctx.arc(68, 66, 7, 0, Math.PI * 2);
    ctx.fill();

    ctx.font = `700 24px ${fontStack}`;
    ctx.fillStyle = '#E5E7EB';
    const topRouteLabel = `${flight.origin.iata} → ${flight.destination.iata}  ·  ${formatDurationShort(
      flight.durationMinutes
    )}`;
    ctx.fillText(topRouteLabel, 88, 74);

    // Score pill top-right
    const scoreStr = `${winningRating.toFixed(1)} Best`;
    ctx.font = `800 24px ${fontStack}`;
    const scoreW = ctx.measureText(scoreStr).width + 44;
    drawRoundedRect(ctx, W - 56 - scoreW, 40, scoreW, 48, 24);
    ctx.fillStyle = 'rgba(52, 211, 153, 0.16)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(52, 211, 153, 0.45)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = '#34D399';
    ctx.fillText(scoreStr, W - 56 - scoreW + 22, 72);

    // Emblem circle (Sunset airplane window + yellow mountain peak)
    const cx = 104;
    const cy = 178;
    drawRoundedRect(ctx, cx - 48, cy - 48, 96, 96, 28);
    ctx.fillStyle = '#121722';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Airplane window frame + yellow mountain inside emblem
    drawRoundedRect(ctx, cx - 22, cy - 30, 44, 60, 22);
    ctx.strokeStyle = '#38BDF8';
    ctx.lineWidth = 3.5;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx - 15, cy + 12);
    ctx.lineTo(cx, cy - 4);
    ctx.lineTo(cx + 15, cy + 12);
    ctx.strokeStyle = '#FBBF24';
    ctx.lineWidth = 3.5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy - 13, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = '#FDE047';
    ctx.fill();

    // Headline + Subheadline
    ctx.fillStyle = '#FFFFFF';
    ctx.font = `800 44px ${fontStack}`;
    const trimmedHeadline = headline.length > 34 ? `${headline.slice(0, 33).trim()}` : headline;
    ctx.fillText(trimmedHeadline, 180, 168);

    ctx.fillStyle = '#9CA3AF';
    ctx.font = `500 26px ${fontStack}`;
    const trimmedSub = subheadline.length > 56 ? `${subheadline.slice(0, 55).trim()}` : subheadline;
    ctx.fillText(trimmedSub, 180, 208);

    // Divider line
    ctx.beginPath();
    ctx.moveTo(56, 266);
    ctx.lineTo(W - 56, 266);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Left vs Right Score Comparison + Brand URL row (Real App signature row)
    ctx.font = `700 24px ${fontStack}`;
    ctx.fillStyle = recommendedSide === 'LEFT' ? '#38BDF8' : '#9CA3AF';
    const leftTxt = `Left ${flight.aiOverview.leftRating.toFixed(1)}`;
    ctx.fillText(leftTxt, 56, 314);
    const leftW = ctx.measureText(leftTxt).width;

    ctx.fillStyle = 'rgba(255,255,255,0.3)';
    ctx.fillText('·', 56 + leftW + 16, 314);

    ctx.fillStyle = recommendedSide === 'RIGHT' ? '#FF9F0A' : '#9CA3AF';
    ctx.fillText(`Right ${flight.aiOverview.rightRating.toFixed(1)}`, 56 + leftW + 36, 314);

    ctx.font = `700 24px ${fontStack}`;
    ctx.fillStyle = '#FFFFFF';
    const brandStr = 'Window Seat 3D';
    const brandW = ctx.measureText(brandStr).width;
    ctx.fillText(brandStr, W - 56 - brandW, 314);

    // Emerald Hashtags row
    ctx.font = `600 25px ${fontStack}`;
    ctx.fillStyle = '#34D399';
    ctx.fillText(hashtags.join('   '), 56, 378);

    // Two crisp highlight rows
    ctx.font = `500 25px ${fontStack}`;
    ctx.fillStyle = '#F3F4F6';
    const b1 = bulletOne.length > 68 ? `${bulletOne.slice(0, 67).replace(/\s+\S*$/, '')}` : bulletOne;
    ctx.fillText(`✦  ${b1}`, 56, 442);

    ctx.fillStyle = '#9CA3AF';
    ctx.font = `500 23px ${fontStack}`;
    ctx.fillText(`✈  ${bulletTwo}`, 56, 488);

    // Mini Flight Corridor Scrubber Track with Colored Landmark Dots at bottom of card
    const trackX = 64;
    const trackW = W - 128;
    const trackY = 566;
    drawRoundedRect(ctx, trackX, trackY - 4, trackW, 8, 4);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.fill();

    const lineGrad = ctx.createLinearGradient(trackX, 0, trackX + trackW, 0);
    lineGrad.addColorStop(0, '#FBBF24');
    lineGrad.addColorStop(0.18, '#30D158');
    lineGrad.addColorStop(0.5, '#38BDF8');
    lineGrad.addColorStop(0.82, '#30D158');
    lineGrad.addColorStop(1, '#FBBF24');
    const progFrac = spotlightPoi ? Math.max(0.06, spotlightPoi.progressPct / 100) : 1;
    drawRoundedRect(ctx, trackX, trackY - 4, trackW * progFrac, 8, 4);
    ctx.fillStyle = lineGrad;
    ctx.fill();

    for (const p of flight.pois) {
      const px = trackX + (Math.max(3, Math.min(97, p.progressPct)) / 100) * trackW;
      ctx.beginPath();
      ctx.arc(px, trackY, spotlightPoi?.id === p.id ? 10 : 7, 0, Math.PI * 2);
      ctx.fillStyle =
        spotlightPoi?.id === p.id
          ? '#FFFFFF'
          : p.side === 'LEFT'
          ? '#38BDF8'
          : p.side === 'RIGHT'
          ? '#FF9F0A'
          : '#30D158';
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#090C12';
      ctx.stroke();
    }

    ctx.font = `700 20px ${fontStack}`;
    ctx.fillStyle = '#9CA3AF';
    ctx.fillText(flight.origin.iata, trackX, trackY + 38);
    const destW = ctx.measureText(flight.destination.iata).width;
    ctx.fillText(flight.destination.iata, trackX + trackW - destW, trackY + 38);

    return new Promise((resolve) => {
      canvas.toBlob((b) => resolve(b), 'image/png', 1);
    });
  }, [
    bulletOne,
    bulletTwo,
    flight,
    hashtags,
    headline,
    recommendedSide,
    spotlightPoi,
    subheadline,
    winningRating,
  ]);

  const handleSavePng = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const blob = await renderCardBlob();
      if (!blob) return;
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const slug = spotlightPoi
        ? `${flight.origin.iata}-${flight.destination.iata}-${spotlightPoi.name
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .slice(0, 20)}`
        : `${flight.origin.iata}-${flight.destination.iata}-window-seat`;
      a.href = objUrl;
      a.download = `${slug}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(objUrl), 3000);
      flashBadge('saved');
    } finally {
      setBusy(false);
    }
  };

  const handleCopyImage = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const blob = await renderCardBlob();
      if (
        blob &&
        typeof navigator !== 'undefined' &&
        navigator.clipboard &&
        typeof navigator.clipboard.write === 'function' &&
        typeof ClipboardItem !== 'undefined'
      ) {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        flashBadge('copied-img');
        return;
      }
      // Fallback on browsers restricting image clipboard: copy share summary + URL
      await navigator.clipboard?.writeText(`${shareText}\n${shareUrl}`);
      flashBadge('copied-link');
    } catch {
      try {
        await navigator.clipboard?.writeText(`${shareText}\n${shareUrl}`);
        flashBadge('copied-link');
      } catch {
        // ignore
      }
    } finally {
      setBusy(false);
    }
  };

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard?.writeText(shareUrl);
      flashBadge('copied-link');
    } catch {
      // ignore
    }
  };

  const handleNativeShare = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const blob = await renderCardBlob();
      if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        if (blob && typeof navigator.canShare === 'function') {
          const file = new File(
            [blob],
            `window-seat-${flight.origin.iata}-${flight.destination.iata}.png`,
            { type: 'image/png' }
          );
          if (navigator.canShare({ files: [file] })) {
            await navigator.share({
              files: [file],
              title: `${flight.origin.iata} → ${flight.destination.iata} · Window Seat`,
              text: shareText,
              url: shareUrl,
            });
            return;
          }
        }
        await navigator.share({
          title: `${flight.origin.iata} → ${flight.destination.iata} · Window Seat`,
          text: shareText,
          url: shareUrl,
        });
        return;
      }
      await handleCopyLink();
    } catch {
      // user cancelled native sheet
    } finally {
      setBusy(false);
    }
  };

  const encodedFull = encodeURIComponent(`${shareText}\n${shareUrl}`);
  const encodedX = encodeURIComponent(shareText);
  const encodedUrl = encodeURIComponent(shareUrl);

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-[110] bg-black/80 backdrop-blur-md flex items-end sm:items-center justify-center p-3 sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[440px] rounded-[28px] bg-[#090B10] border border-white/[0.13] shadow-[0_28px_90px_rgba(0,0,0,0.92)] p-4 sm:p-5 space-y-4 text-left animate-in fade-in zoom-in-95 duration-150"
      >
        {/* Top Sheet Bar */}
        <div className="flex items-center justify-between">
          <span className="text-[13px] font-bold text-white/85 tracking-tight">
            {spotlightPoi ? 'Share Scenic Sight' : 'Share Flight Verdict'}
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close share sheet"
            className="w-9 h-9 rounded-full bg-white/[0.08] hover:bg-white/[0.16] active:scale-95 flex items-center justify-center text-white/80 hover:text-white transition cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Real App (@realapp)-Style Screenshot Card + Attached Split Save / Copy Bar */}
        <div className="rounded-[22px] bg-[#0D1017] border border-white/[0.12] overflow-hidden shadow-[0_14px_40px_rgba(0,0,0,0.75)]">
          <div className="p-4 space-y-3 relative overflow-hidden">
            {/* Top Route + Score Row */}
            <div className="flex items-center justify-between gap-2 text-[11.5px]">
              <div className="flex items-center gap-1.5 font-semibold text-white/80">
                <span className="w-2 h-2 rounded-full bg-[#34D399]" />
                <span className="font-mono-tabular">
                  {flight.origin.iata} → {flight.destination.iata}
                </span>
                <span className="text-white/35">·</span>
                <span className="text-white/55">{formatDurationShort(flight.durationMinutes)}</span>
              </div>
              <span className="px-2 py-0.5 rounded-full bg-[#34D399]/15 border border-[#34D399]/40 text-[#34D399] text-[11px] font-bold font-mono-tabular">
                {winningRating.toFixed(1)} Best ({otherRating.toFixed(1)})
              </span>
            </div>

            {/* Hero Emblem + Verdict Headline */}
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-2xl bg-[#131823] border border-white/[0.12] flex items-center justify-center shrink-0">
                <WindowSeatLogo className="w-6 h-6" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-[16px] font-extrabold text-white tracking-tight leading-snug">
                  {headline}
                </div>
                <div className="text-[12px] text-white/60 leading-snug mt-0.5">
                  {subheadline}
                </div>
              </div>
            </div>

            {/* Signature Divider Row: Left/Right Ratings + Brand */}
            <div className="pt-2.5 border-t border-white/[0.08] flex items-center justify-between text-[11.5px]">
              <div className="flex items-center gap-2 font-semibold font-mono-tabular">
                <span className={recommendedSide === 'LEFT' ? 'text-[#38BDF8]' : 'text-white/55'}>
                  Left {flight.aiOverview.leftRating.toFixed(1)}
                </span>
                <span className="text-white/25">·</span>
                <span className={recommendedSide === 'RIGHT' ? 'text-[#FF9F0A]' : 'text-white/55'}>
                  Right {flight.aiOverview.rightRating.toFixed(1)}
                </span>
              </div>
              <span className="font-bold text-white/90 tracking-tight">Window Seat 3D</span>
            </div>

            {/* Emerald Hashtags */}
            <div className="flex flex-wrap gap-x-2.5 gap-y-1 text-[11.5px] font-semibold text-[#34D399]">
              {hashtags.map((tag) => (
                <span key={tag}>{tag}</span>
              ))}
            </div>

            {/* Two Stat Callout Lines */}
            <div className="space-y-1 text-[12px]">
              <div className="text-white/90 leading-snug line-clamp-2">{bulletOne}</div>
              <div className="text-white/55 text-[11px] font-mono-tabular">{bulletTwo}</div>
            </div>

            {/* Mini Corridor Track with Colored Landmark Dots */}
            <div className="pt-1">
              <div className="relative h-1.5 rounded-full bg-white/[0.12]">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-[#FBBF24] via-[#30D158] to-[#38BDF8]"
                  style={{
                    width: `${
                      spotlightPoi ? Math.max(6, Math.min(100, spotlightPoi.progressPct)) : 100
                    }%`,
                  }}
                />
                {flight.pois.map((p) => {
                  const leftPct = Math.max(3, Math.min(97, p.progressPct));
                  const isSpot = spotlightPoi?.id === p.id;
                  const dotCls = isSpot
                    ? 'bg-white w-2.5 h-2.5'
                    : p.side === 'LEFT'
                    ? 'bg-[#38BDF8] w-[5.5px] h-[5.5px]'
                    : p.side === 'RIGHT'
                    ? 'bg-[#FF9F0A] w-[5.5px] h-[5.5px]'
                    : 'bg-[#30D158] w-[5.5px] h-[5.5px]';
                  return (
                    <span
                      key={p.id}
                      style={{ left: `${leftPct}%` }}
                      className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full ring-1 ring-[#0D1017] ${dotCls}`}
                    />
                  );
                })}
              </div>
            </div>
          </div>

          {/* Attached Split Save / Copy Action Bar (Real App Layout) */}
          <div className="grid grid-cols-2 divide-x divide-white/[0.09] border-t border-white/[0.09] bg-[#121620]">
            <button
              type="button"
              onClick={handleSavePng}
              disabled={busy}
              className="h-11 flex items-center justify-center gap-2 text-[13px] font-bold text-white hover:bg-white/[0.06] active:scale-[0.98] transition cursor-pointer"
            >
              {statusBadge === 'saved' ? (
                <>
                  <Check className="w-4 h-4 text-[#34D399]" />
                  <span className="text-[#34D399]">Saved</span>
                </>
              ) : (
                <>
                  <Download className="w-4 h-4 text-white/85" />
                  <span>Save</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={handleCopyImage}
              disabled={busy}
              className="h-11 flex items-center justify-center gap-2 text-[13px] font-bold text-white hover:bg-white/[0.06] active:scale-[0.98] transition cursor-pointer"
            >
              {statusBadge === 'copied-img' ? (
                <>
                  <Check className="w-4 h-4 text-[#34D399]" />
                  <span className="text-[#34D399]">Copied</span>
                </>
              ) : (
                <>
                  <ImageIcon className="w-4 h-4 text-white/85" />
                  <span>Copy</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Share to Circular App Row */}
        <div className="space-y-2.5">
          <div className="text-[13px] font-bold text-white">Share to</div>
          <div className="grid grid-cols-5 gap-2 text-center">
            <button
              type="button"
              onClick={handleCopyLink}
              className="flex flex-col items-center gap-1.5 group cursor-pointer"
            >
              <span className="w-12 h-12 rounded-full bg-[#2E8B57] group-hover:brightness-110 active:scale-95 flex items-center justify-center text-white transition shadow-md">
                {statusBadge === 'copied-link' ? (
                  <Check className="w-5 h-5" />
                ) : (
                  <Link2 className="w-5 h-5" />
                )}
              </span>
              <span className="text-[11px] text-white/75 font-medium whitespace-nowrap">
                {statusBadge === 'copied-link' ? 'Copied' : 'Copy Link'}
              </span>
            </button>

            <a
              href={`https://wa.me/?text=${encodedFull}`}
              target="_blank"
              rel="noopener noreferrer"
              className="flex flex-col items-center gap-1.5 group"
            >
              <span className="w-12 h-12 rounded-full bg-[#25D366] group-hover:brightness-110 active:scale-95 flex items-center justify-center text-white transition shadow-md">
                <MessageCircle className="w-5 h-5" />
              </span>
              <span className="text-[11px] text-white/75 font-medium whitespace-nowrap">
                WhatsApp
              </span>
            </a>

            <a
              href={`sms:?&body=${encodedFull}`}
              className="flex flex-col items-center gap-1.5 group"
            >
              <span className="w-12 h-12 rounded-full bg-[#0A84FF] group-hover:brightness-110 active:scale-95 flex items-center justify-center text-white transition shadow-md">
                <svg viewBox="0 0 24 24" className="w-5 h-5 fill-current" aria-hidden="true">
                  <path d="M12 3C6.48 3 2 6.82 2 11.5c0 2.45 1.23 4.65 3.2 6.2-.18 1.2-.74 2.38-1.45 3.12-.22.23-.04.61.28.57 1.78-.2 3.45-.88 4.66-1.64.99.29 2.08.45 3.31.45 5.52 0 10-3.82 10-8.7S17.52 3 12 3z" />
                </svg>
              </span>
              <span className="text-[11px] text-white/75 font-medium whitespace-nowrap">
                Messages
              </span>
            </a>

            <a
              href={`https://x.com/intent/tweet?text=${encodedX}&url=${encodedUrl}`}
              target="_blank"
              rel="noopener noreferrer"
              className="flex flex-col items-center gap-1.5 group"
            >
              <span className="w-12 h-12 rounded-full bg-[#111318] border border-white/20 group-hover:bg-white/[0.12] active:scale-95 flex items-center justify-center text-white transition shadow-md">
                <svg viewBox="0 0 24 24" className="w-4 h-4 fill-current" aria-hidden="true">
                  <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
                </svg>
              </span>
              <span className="text-[11px] text-white/75 font-medium whitespace-nowrap">X</span>
            </a>

            <button
              type="button"
              onClick={handleNativeShare}
              className="flex flex-col items-center gap-1.5 group cursor-pointer"
            >
              <span className="w-12 h-12 rounded-full bg-white/[0.12] group-hover:bg-white/[0.2] active:scale-95 flex items-center justify-center text-white transition shadow-md">
                <Redo2 className="w-5 h-5" />
              </span>
              <span className="text-[11px] text-white/75 font-medium whitespace-nowrap">
                Share
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
