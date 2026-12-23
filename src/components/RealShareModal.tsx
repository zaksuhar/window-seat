import React, { useCallback, useMemo, useState } from 'react';
import {
  Check,
  Download,
  Globe,
  Image as ImageIcon,
  Link2,
  MessageCircle,
  Moon,
  Redo2,
  X,
} from 'lucide-react';
import type { FlightRecord, ScenicPOI } from '../types/flight';
import { estimateFlightAltitude } from '../utils/altitude';
import { getAircraftWindowLetters } from '../utils/flightDisplay';
import { simplifyLandmarkName } from '../utils/landmarkNames';
import { WindowSeatLogo } from './WindowSeatLogo';

interface RealShareModalProps {
  flight: FlightRecord;
  spotlightPoi?: ScenicPOI | null;
  initialMapStyle?: 'satellite' | 'dark';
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
  const base = simplifyLandmarkName(raw)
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

function lngLatToTileFloat(lon: number, lat: number, zoom: number): { fx: number; fy: number } {
  const n = Math.pow(2, zoom);
  const clampedLat = Math.max(-84, Math.min(84, lat));
  const latRad = (clampedLat * Math.PI) / 180;
  const fx = ((lon + 180) / 360) * n;
  const fy = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  return { fx, fy };
}

function getTileUrl(style: 'satellite' | 'dark', z: number, x: number, y: number): string {
  const n = Math.pow(2, z);
  const wrappedX = ((x % n) + n) % n;
  const clampedY = Math.max(0, Math.min(n - 1, y));
  if (style === 'satellite') {
    return `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${clampedY}/${wrappedX}`;
  }
  return `https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/${z}/${clampedY}/${wrappedX}`;
}

function loadCorsImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = window.setTimeout(() => resolve(null), 3500);
    img.onload = () => {
      window.clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      resolve(null);
    };
    img.src = url;
  });
}

export const RealShareModal: React.FC<RealShareModalProps> = ({
  flight,
  spotlightPoi = null,
  initialMapStyle = 'satellite',
  onClose,
}) => {
  const [mapStyle, setMapStyle] = useState<'satellite' | 'dark'>(initialMapStyle);
  const [statusBadge, setStatusBadge] = useState<'saved' | 'copied-img' | 'copied-link' | null>(null);
  const [busy, setBusy] = useState(false);

  const recommendedSide = flight.aiOverview.recommendedSide;
  const windowLetters = getAircraftWindowLetters(flight);
  const bestLetter = recommendedSide === 'LEFT' ? windowLetters.left : windowLetters.right;
  const winningRating =
    recommendedSide === 'LEFT' ? flight.aiOverview.leftRating : flight.aiOverview.rightRating;

  // Center imagery preview on the spotlighted POI, or on the top highlight POI of the route
  const previewFocalPoi = useMemo(() => {
    if (spotlightPoi) return spotlightPoi;
    const match = flight.pois.find((p) => p.side === recommendedSide || p.side === 'BOTH');
    return match ?? flight.pois[0] ?? null;
  }, [flight.pois, recommendedSide, spotlightPoi]);

  const focalCoords = useMemo(() => {
    if (previewFocalPoi) {
      const isPolar = Math.abs(previewFocalPoi.lat) >= 64;
      const isMtn =
        previewFocalPoi.category === 'Mountain' ||
        previewFocalPoi.category === 'Volcano' ||
        previewFocalPoi.category === 'Glacier';
      return {
        lat: previewFocalPoi.lat,
        lon: previewFocalPoi.lon,
        zoom: isPolar ? 7 : isMtn ? 11 : 13,
      };
    }
    return {
      lat: (flight.origin.lat + flight.destination.lat) * 0.5,
      lon: (flight.origin.lon + flight.destination.lon) * 0.5,
      zoom: 6,
    };
  }, [flight.destination, flight.origin, previewFocalPoi]);

  const previewTiles = useMemo(() => {
    const { fx, fy } = lngLatToTileFloat(focalCoords.lon, focalCoords.lat, focalCoords.zoom);
    const cx = Math.floor(fx);
    const cy = Math.floor(fy);
    const offsetXPct = (fx - cx) * 100;
    const offsetYPct = (fy - cy) * 100;
    const grid: Array<{ key: string; dx: number; dy: number; url: string }> = [];
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        grid.push({
          key: `${mapStyle}-${focalCoords.zoom}-${cx + dx}-${cy + dy}`,
          dx,
          dy,
          url: getTileUrl(mapStyle, focalCoords.zoom, cx + dx, cy + dy),
        });
      }
    }
    return { grid, offsetXPct, offsetYPct };
  }, [focalCoords, mapStyle]);

  const shareUrl = useMemo(() => {
    if (typeof window === 'undefined') return 'https://zaksuhar.github.io/window-seat/';
    const u = new URL(window.location.origin + window.location.pathname);
    u.searchParams.set('from', flight.origin.iata);
    u.searchParams.set('to', flight.destination.iata);
    if (flight.seat?.code) {
      u.searchParams.set('seat', flight.seat.code);
    }
    if (spotlightPoi) {
      u.searchParams.set('poi', simplifyLandmarkName(spotlightPoi.name));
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

  const cleanPoiTitle = spotlightPoi ? simplifyLandmarkName(spotlightPoi.name) : null;

  const routeHeaderText = `${flight.origin.iata} → ${flight.destination.iata} · ${flight.origin.city} to ${flight.destination.city}`;

  const headline = useMemo(() => {
    if (cleanPoiTitle) {
      return cleanPoiTitle;
    }
    if (flight.seat?.confirmedBeforeTakeoff) {
      return `Seat ${flight.seat.code} · ${flight.seat.side === 'LEFT' ? 'Left' : 'Right'} Window`;
    }
    return `Sit ${recommendedSide === 'LEFT' ? 'Left' : 'Right'} (Window ${bestLetter})`;
  }, [bestLetter, cleanPoiTitle, flight.seat, recommendedSide]);

  const subheadline = useMemo(() => {
    if (spotlightPoi) {
      const alt = estimateFlightAltitude(flight, spotlightPoi.progressPct).formattedFt;
      const sideText =
        spotlightPoi.side === 'BOTH'
          ? 'Both Windows'
          : `${spotlightPoi.side === 'LEFT' ? 'Left' : 'Right'} Window`;
      return `${sideText} · ${formatDurationShort(spotlightPoi.etaMinutes)} into flight · ${alt}`;
    }
    const names = topWinningPois.map((p) => simplifyLandmarkName(p.name)).filter(Boolean);
    return names.length > 0
      ? `Top sights: ${names.join(', ')}`
      : `${flight.pois.length} curated aerial sights along route`;
  }, [flight, spotlightPoi, topWinningPois]);

  const hashtags = useMemo(() => {
    const tags: string[] = [
      (spotlightPoi?.side ?? recommendedSide) === 'LEFT'
        ? '#leftwindow'
        : (spotlightPoi?.side ?? recommendedSide) === 'RIGHT'
        ? '#rightwindow'
        : '#bothwindows',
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

  const shareText = useMemo(() => {
    if (spotlightPoi && cleanPoiTitle) {
      const sideWord =
        spotlightPoi.side === 'BOTH'
          ? 'window'
          : `${spotlightPoi.side.toLowerCase()} window`;
      return `${cleanPoiTitle} from the ${sideWord} on ${flight.origin.iata} → ${flight.destination.iata} (${flight.origin.city} to ${flight.destination.city}) via Window Seat`;
    }
    return `${flight.origin.iata} → ${flight.destination.iata}: Sit on the ${
      recommendedSide === 'LEFT' ? 'Left' : 'Right'
    } Window (${bestLetter}) · ${winningRating.toFixed(1)}/10 scenic score on Window Seat`;
  }, [bestLetter, cleanPoiTitle, flight, recommendedSide, spotlightPoi, winningRating]);

  const flashBadge = (kind: 'saved' | 'copied-img' | 'copied-link') => {
    setStatusBadge(kind);
    window.setTimeout(() => {
      setStatusBadge((curr) => (curr === kind ? null : curr));
    }, 2200);
  };

  const activeSide = spotlightPoi?.side ?? recommendedSide;
  const pinColorHex =
    activeSide === 'LEFT' ? '#38BDF8' : activeSide === 'RIGHT' ? '#FF9F0A' : '#30D158';

  /**
   * Renders a crisp 1080x760 2x Retina card PNG with live Satellite or Dark geospatial map banner,
   * Landmark Name, From -> To Airports, and route progress dots.
   */
  const renderCardBlob = useCallback(async (): Promise<Blob | null> => {
    const W = 1080;
    const H = 760;
    const BANNER_H = 330;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    drawRoundedRect(ctx, 0, 0, W, H, 44);
    ctx.fillStyle = '#090C12';
    ctx.fill();
    ctx.save();
    drawRoundedRect(ctx, 0, 0, W, H, 44);
    ctx.clip();

    // 1. Draw Satellite or Dark Mode 3x3 Geospatial Tile Mosaic inside Top Banner
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, W, BANNER_H);
    ctx.clip();
    ctx.fillStyle = mapStyle === 'satellite' ? '#0C1829' : '#080D16';
    ctx.fillRect(0, 0, W, BANNER_H);

    const { fx, fy } = lngLatToTileFloat(focalCoords.lon, focalCoords.lat, focalCoords.zoom);
    const cx = Math.floor(fx);
    const cy = Math.floor(fy);
    const tileDrawSize = 420;
    const centerPxX = W * 0.5 - (fx - cx) * tileDrawSize;
    const centerPxY = BANNER_H * 0.52 - (fy - cy) * tileDrawSize;

    const tileJobs: Array<Promise<{ img: HTMLImageElement | null; dx: number; dy: number }>> = [];
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const url = getTileUrl(mapStyle, focalCoords.zoom, cx + dx, cy + dy);
        tileJobs.push(loadCorsImage(url).then((img) => ({ img, dx, dy })));
      }
    }
    const loadedTiles = await Promise.all(tileJobs);
    for (const t of loadedTiles) {
      if (t.img) {
        ctx.drawImage(
          t.img,
          centerPxX + t.dx * tileDrawSize,
          centerPxY + t.dy * tileDrawSize,
          tileDrawSize + 1,
          tileDrawSize + 1
        );
      }
    }

    if (mapStyle === 'dark') {
      ctx.fillStyle = 'rgba(7, 13, 24, 0.36)';
      ctx.fillRect(0, 0, W, BANNER_H);
    }

    // Smooth bottom gradient fade into dark card body
    const bannerFade = ctx.createLinearGradient(0, BANNER_H * 0.35, 0, BANNER_H);
    bannerFade.addColorStop(0, 'rgba(9, 12, 18, 0)');
    bannerFade.addColorStop(0.75, 'rgba(9, 12, 18, 0.65)');
    bannerFade.addColorStop(1, '#090C12');
    ctx.fillStyle = bannerFade;
    ctx.fillRect(0, 0, W, BANNER_H);

    // Glowing Landmark Pin at Banner Focal Center
    const pinX = W * 0.5;
    const pinY = BANNER_H * 0.5;
    ctx.beginPath();
    ctx.arc(pinX, pinY, 22, 0, Math.PI * 2);
    ctx.fillStyle = `${pinColorHex}40`;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(pinX, pinY, 11, 0, Math.PI * 2);
    ctx.fillStyle = pinColorHex;
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#FFFFFF';
    ctx.stroke();
    ctx.restore();

    const fontStack = '-apple-system, BlinkMacSystemFont, "SF Pro Display", "Inter", sans-serif';

    // Top-left Route Pill overlay on map banner
    const routePillTxt = `${flight.origin.iata} → ${flight.destination.iata}`;
    ctx.font = `800 24px ${fontStack}`;
    const rpW = ctx.measureText(routePillTxt).width + 44;
    drawRoundedRect(ctx, 44, 36, rpW, 50, 25);
    ctx.fillStyle = 'rgba(9, 12, 18, 0.82)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.18)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(routePillTxt, 66, 69);

    // Top-right Side / Score Pill overlay on map banner
    const sidePillTxt = spotlightPoi
      ? activeSide === 'LEFT'
        ? '← Left Window'
        : activeSide === 'RIGHT'
        ? 'Right Window →'
        : '↔ Both Windows'
      : `${winningRating.toFixed(1)} Best Side`;
    ctx.font = `800 23px ${fontStack}`;
    const spW = ctx.measureText(sidePillTxt).width + 44;
    drawRoundedRect(ctx, W - 44 - spW, 36, spW, 50, 25);
    ctx.fillStyle = 'rgba(9, 12, 18, 0.84)';
    ctx.fill();
    ctx.strokeStyle = `${pinColorHex}88`;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = pinColorHex;
    ctx.fillText(sidePillTxt, W - 44 - spW + 22, 69);

    // 2. Card Body: Emblem + Landmark / Verdict Title + From -> To Airports
    const bodyY = BANNER_H + 14;
    drawRoundedRect(ctx, 56, bodyY, 84, 84, 24);
    ctx.fillStyle = '#131926';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.15)';
    ctx.lineWidth = 2;
    ctx.stroke();

    const ecx = 98;
    const ecy = bodyY + 42;
    drawRoundedRect(ctx, ecx - 19, ecy - 26, 38, 52, 19);
    ctx.strokeStyle = '#38BDF8';
    ctx.lineWidth = 3.2;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(ecx - 13, ecy + 10);
    ctx.lineTo(ecx, ecy - 4);
    ctx.lineTo(ecx + 13, ecy + 10);
    ctx.strokeStyle = '#FBBF24';
    ctx.lineWidth = 3.2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke();

    ctx.fillStyle = '#FFFFFF';
    ctx.font = `800 44px ${fontStack}`;
    const trimmedHead = headline.length > 34 ? headline.slice(0, 34).trim() : headline;
    ctx.fillText(trimmedHead, 164, bodyY + 44);

    ctx.fillStyle = '#9CA3AF';
    ctx.font = `600 25px ${fontStack}`;
    const airportLine = `${flight.origin.city} (${flight.origin.iata}) → ${flight.destination.city} (${flight.destination.iata})`;
    ctx.fillText(
      airportLine.length > 56 ? airportLine.slice(0, 56).trim() : airportLine,
      164,
      bodyY + 80
    );

    // Subheadline + Brand row
    ctx.beginPath();
    ctx.moveTo(56, bodyY + 116);
    ctx.lineTo(W - 56, bodyY + 116);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.font = `600 24px ${fontStack}`;
    ctx.fillStyle = '#E5E7EB';
    const subTrim = subheadline.length > 54 ? subheadline.slice(0, 54).trim() : subheadline;
    ctx.fillText(subTrim, 56, bodyY + 158);

    ctx.font = `700 24px ${fontStack}`;
    ctx.fillStyle = '#38BDF8';
    const brandStr = 'Window Seat 3D';
    const bw = ctx.measureText(brandStr).width;
    ctx.fillText(brandStr, W - 56 - bw, bodyY + 158);

    // Emerald Hashtags
    ctx.font = `600 24px ${fontStack}`;
    ctx.fillStyle = '#34D399';
    ctx.fillText(hashtags.join('   '), 56, bodyY + 212);

    // Mini Flight Corridor Scrubber Track at Bottom
    const trackX = 64;
    const trackW = W - 128;
    const trackY = H - 86;
    drawRoundedRect(ctx, trackX, trackY - 4, trackW, 8, 4);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.fill();

    const lineGrad = ctx.createLinearGradient(trackX, 0, trackX + trackW, 0);
    lineGrad.addColorStop(0, '#FBBF24');
    lineGrad.addColorStop(0.2, '#30D158');
    lineGrad.addColorStop(0.5, '#38BDF8');
    lineGrad.addColorStop(0.8, '#30D158');
    lineGrad.addColorStop(1, '#FBBF24');
    const progFrac = spotlightPoi ? Math.max(0.06, spotlightPoi.progressPct / 100) : 1;
    drawRoundedRect(ctx, trackX, trackY - 4, trackW * progFrac, 8, 4);
    ctx.fillStyle = lineGrad;
    ctx.fill();

    for (const p of flight.pois) {
      const px = trackX + (Math.max(3, Math.min(97, p.progressPct)) / 100) * trackW;
      const isSpot = spotlightPoi?.id === p.id;
      ctx.beginPath();
      ctx.arc(px, trackY, isSpot ? 11 : 7, 0, Math.PI * 2);
      ctx.fillStyle = isSpot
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

    ctx.restore();
    drawRoundedRect(ctx, 1.5, 1.5, W - 3, H - 3, 42.5);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = 3;
    ctx.stroke();

    return new Promise((resolve) => {
      canvas.toBlob((b) => resolve(b), 'image/png', 1);
    });
  }, [
    activeSide,
    flight,
    focalCoords,
    hashtags,
    headline,
    mapStyle,
    pinColorHex,
    spotlightPoi,
    subheadline,
    winningRating,
  ]);

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard?.writeText(shareUrl);
      flashBadge('copied-link');
    } catch {
      // ignore
    }
  };

  const handleSavePng = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const blob = await renderCardBlob();
      if (!blob) return;
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const slug = cleanPoiTitle
        ? `${flight.origin.iata}-${flight.destination.iata}-${cleanPoiTitle
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')}`
        : `${flight.origin.iata}-${flight.destination.iata}-window-seat`;
      a.href = objUrl;
      a.download = `${slug}-${mapStyle}.png`;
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
              title: `${headline} · ${flight.origin.iata} → ${flight.destination.iata}`,
              text: shareText,
              url: shareUrl,
            });
            return;
          }
        }
        await navigator.share({
          title: `${headline} · ${flight.origin.iata} → ${flight.destination.iata}`,
          text: shareText,
          url: shareUrl,
        });
        return;
      }
      await handleCopyLink();
    } catch {
      // cancelled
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
      className="fixed inset-0 z-[110] bg-black/82 backdrop-blur-md flex items-end sm:items-center justify-center p-3 sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[440px] rounded-[28px] bg-[#090B10] border border-white/[0.13] shadow-[0_28px_90px_rgba(0,0,0,0.92)] p-4 sm:p-5 space-y-4 text-left"
      >
        {/* Top Sheet Bar with Satellite vs Dark Mode Toggle */}
        <div className="flex items-center justify-between gap-2">
          <span className="text-[13px] font-bold text-white/90 tracking-tight">
            {spotlightPoi ? 'Share Landmark' : 'Share Flight Verdict'}
          </span>

          <div className="flex items-center gap-2">
            <div
              role="group"
              aria-label="Share card map imagery style"
              className="inline-flex items-center p-0.5 rounded-full bg-white/[0.07] border border-white/[0.12]"
            >
              <button
                type="button"
                onClick={() => setMapStyle('satellite')}
                className={`px-2.5 py-1 rounded-full text-[11px] font-semibold flex items-center gap-1 transition cursor-pointer ${
                  mapStyle === 'satellite'
                    ? 'bg-white text-black shadow-sm'
                    : 'text-white/65 hover:text-white'
                }`}
              >
                <Globe className="w-3 h-3" />
                <span>Satellite</span>
              </button>
              <button
                type="button"
                onClick={() => setMapStyle('dark')}
                className={`px-2.5 py-1 rounded-full text-[11px] font-semibold flex items-center gap-1 transition cursor-pointer ${
                  mapStyle === 'dark'
                    ? 'bg-white text-black shadow-sm'
                    : 'text-white/65 hover:text-white'
                }`}
              >
                <Moon className="w-3 h-3" />
                <span>Dark</span>
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close share sheet"
              className="w-9 h-9 rounded-full bg-white/[0.08] hover:bg-white/[0.16] active:scale-95 flex items-center justify-center text-white/80 hover:text-white transition cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Real App-Style Visual Card (Live Satellite / Dark Map Banner + Landmark Name + From -> To + Link / Save / Copy) */}
        <div className="rounded-[22px] bg-[#0B0E15] border border-white/[0.12] overflow-hidden shadow-[0_14px_40px_rgba(0,0,0,0.75)]">
          {/* Geospatial Satellite / Dark Banner */}
          <div className="relative h-[152px] w-full overflow-hidden bg-[#080D16]">
            <div
              aria-hidden="true"
              className="absolute left-1/2 top-1/2 w-[540px] h-[540px] grid grid-cols-3 grid-rows-3 pointer-events-none"
              style={{
                transform: `translate(calc(-33.333% - ${
                  (previewTiles.offsetXPct / 100) * 180
                }px), calc(-33.333% - ${(previewTiles.offsetYPct / 100) * 180}px))`,
              }}
            >
              {previewTiles.grid.map((tile) => (
                <img
                  key={tile.key}
                  src={tile.url}
                  alt=""
                  crossOrigin="anonymous"
                  className={`w-[180px] h-[180px] object-cover block ${
                    mapStyle === 'dark' ? 'brightness-90 contrast-125' : 'saturate-110 contrast-105'
                  }`}
                />
              ))}
            </div>
            {mapStyle === 'dark' && (
              <div className="absolute inset-0 bg-[#060C18]/35 pointer-events-none" />
            )}
            <div className="absolute inset-0 bg-gradient-to-t from-[#0B0E15] via-[#0B0E15]/25 to-black/25 pointer-events-none" />

            {/* Top Overlay Pills: From -> To Airport + Window Side */}
            <div className="absolute top-3 left-3 right-3 flex items-center justify-between gap-2 z-10">
              <span className="px-2.5 py-1 rounded-full bg-black/75 backdrop-blur-md border border-white/15 text-[11px] font-bold font-mono-tabular text-white">
                {flight.origin.iata} → {flight.destination.iata}
              </span>
              <span
                className="px-2.5 py-1 rounded-full bg-black/75 backdrop-blur-md border text-[11px] font-bold"
                style={{
                  color: pinColorHex,
                  borderColor: `${pinColorHex}66`,
                }}
              >
                {spotlightPoi
                  ? activeSide === 'LEFT'
                    ? '← Left Window'
                    : activeSide === 'RIGHT'
                    ? 'Right Window →'
                    : '↔ Both Windows'
                  : `${winningRating.toFixed(1)} Best Side`}
              </span>
            </div>

            {/* Center Focal Landmark Pin */}
            <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 pointer-events-none flex items-center justify-center">
              <span
                className="w-3.5 h-3.5 rounded-full border-2 border-white shadow-lg"
                style={{
                  backgroundColor: pinColorHex,
                  boxShadow: `0 0 0 6px ${pinColorHex}44, 0 2px 10px rgba(0,0,0,0.85)`,
                }}
              />
            </div>
          </div>

          {/* Card Body: Landmark Name + From -> To Cities + Timeline Track */}
          <div className="px-4 pb-4 pt-2 space-y-2.5">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#131823] border border-white/[0.12] flex items-center justify-center shrink-0">
                <WindowSeatLogo className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-[16px] font-extrabold text-white tracking-tight leading-snug">
                  {headline}
                </div>
                <div className="text-[12px] text-white/65 font-medium leading-snug mt-0.5">
                  {routeHeaderText}
                </div>
              </div>
            </div>

            <div className="pt-2 border-t border-white/[0.08] flex items-center justify-between gap-2 text-[11.5px]">
              <span className="text-white/80 font-medium">{subheadline}</span>
              <span className="font-bold text-[#38BDF8] shrink-0">Window Seat</span>
            </div>

            <div className="flex flex-wrap gap-x-2.5 gap-y-1 text-[11px] font-semibold text-[#34D399]">
              {hashtags.map((tag) => (
                <span key={tag}>{tag}</span>
              ))}
            </div>

            <div className="pt-0.5">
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
                      className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full ring-1 ring-[#0B0E15] ${dotCls}`}
                    />
                  );
                })}
              </div>
            </div>
          </div>

          {/* Attached 3-Button Bar in Exact Requested Order: Link · Save · Copy */}
          <div className="grid grid-cols-3 divide-x divide-white/[0.09] border-t border-white/[0.09] bg-[#121620]">
            <button
              type="button"
              onClick={handleCopyLink}
              className="h-11 flex items-center justify-center gap-1.5 text-[12.5px] font-bold text-white hover:bg-white/[0.06] active:scale-[0.98] transition cursor-pointer"
            >
              {statusBadge === 'copied-link' ? (
                <>
                  <Check className="w-4 h-4 text-[#34D399]" />
                  <span className="text-[#34D399]">Copied</span>
                </>
              ) : (
                <>
                  <Link2 className="w-4 h-4 text-white/85" />
                  <span>Link</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleSavePng}
              disabled={busy}
              className="h-11 flex items-center justify-center gap-1.5 text-[12.5px] font-bold text-white hover:bg-white/[0.06] active:scale-[0.98] transition cursor-pointer"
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
              className="h-11 flex items-center justify-center gap-1.5 text-[12.5px] font-bold text-white hover:bg-white/[0.06] active:scale-[0.98] transition cursor-pointer"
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

        {/* Share to Row */}
        <div className="space-y-2">
          <div className="text-[12.5px] font-bold text-white/85">Share to</div>
          <div className="grid grid-cols-4 gap-2 text-center">
            <a
              href={`https://wa.me/?text=${encodedFull}`}
              target="_blank"
              rel="noopener noreferrer"
              className="flex flex-col items-center gap-1 group"
            >
              <span className="w-11 h-11 rounded-full bg-[#25D366] group-hover:brightness-110 active:scale-95 flex items-center justify-center text-white transition shadow-md">
                <MessageCircle className="w-4 h-4" />
              </span>
              <span className="text-[11px] text-white/75 font-medium">WhatsApp</span>
            </a>

            <a
              href={`sms:?&body=${encodedFull}`}
              className="flex flex-col items-center gap-1 group"
            >
              <span className="w-11 h-11 rounded-full bg-[#0A84FF] group-hover:brightness-110 active:scale-95 flex items-center justify-center text-white transition shadow-md">
                <svg viewBox="0 0 24 24" className="w-4 h-4 fill-current" aria-hidden="true">
                  <path d="M12 3C6.48 3 2 6.82 2 11.5c0 2.45 1.23 4.65 3.2 6.2-.18 1.2-.74 2.38-1.45 3.12-.22.23-.04.61.28.57 1.78-.2 3.45-.88 4.66-1.64.99.29 2.08.45 3.31.45 5.52 0 10-3.82 10-8.7S17.52 3 12 3z" />
                </svg>
              </span>
              <span className="text-[11px] text-white/75 font-medium">Messages</span>
            </a>

            <a
              href={`https://x.com/intent/tweet?text=${encodedX}&url=${encodedUrl}`}
              target="_blank"
              rel="noopener noreferrer"
              className="flex flex-col items-center gap-1 group"
            >
              <span className="w-11 h-11 rounded-full bg-[#111318] border border-white/20 group-hover:bg-white/[0.12] active:scale-95 flex items-center justify-center text-white transition shadow-md">
                <svg viewBox="0 0 24 24" className="w-4 h-4 fill-current" aria-hidden="true">
                  <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
                </svg>
              </span>
              <span className="text-[11px] text-white/75 font-medium">X</span>
            </a>

            <button
              type="button"
              onClick={handleNativeShare}
              className="flex flex-col items-center gap-1 group cursor-pointer"
            >
              <span className="w-11 h-11 rounded-full bg-white/[0.12] group-hover:bg-white/[0.2] active:scale-95 flex items-center justify-center text-white transition shadow-md">
                <Redo2 className="w-4 h-4" />
              </span>
              <span className="text-[11px] text-white/75 font-medium">Share</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
