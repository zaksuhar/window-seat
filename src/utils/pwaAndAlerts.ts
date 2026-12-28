import { useEffect, useState } from 'react';
import type { ScenicPOI, FlightRecord } from '../types/flight';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isIOS, setIsIOS] = useState(false);

  useEffect(() => {
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    setIsInstalled(isStandalone);

    const ua = window.navigator.userAgent.toLowerCase();
    setIsIOS(/iphone|ipad|ipod/.test(ua));

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const install = async () => {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsInstalled(true);
      setDeferredPrompt(null);
      return true;
    }
    return false;
  };

  return {
    isInstallable: !!deferredPrompt,
    isInstalled,
    isIOS,
    install,
  };
}

export function useOnlineStatus() {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  return isOnline;
}

export async function requestScenicNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  if (Notification.permission === 'granted') {
    return 'granted';
  }
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

const recentPoiNotifMap = new Map<string, number>();
let lastGlobalNotifAt = 0;

export async function dispatchScenicPushNotification(
  flight: FlightRecord,
  poi: ScenicPOI,
  leadMinutes: number,
  forceManual = false
): Promise<boolean> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return false;
  }
  if (Notification.permission !== 'granted') {
    return false;
  }

  const now = Date.now();
  const dedupeKey = `${flight.id}:${poi.id}`;
  if (!forceManual) {
    const prevPoiAt = recentPoiNotifMap.get(dedupeKey) ?? 0;
    if (now - prevPoiAt < 10 * 60 * 1000) return false;
    if (now - lastGlobalNotifAt < 12 * 1000) return false;
  }
  recentPoiNotifMap.set(dedupeKey, now);
  lastGlobalNotifAt = now;

  const dirArrow = poi.side === 'LEFT' ? '←' : poi.side === 'RIGHT' ? '→' : '↔';
  const basePoiName = poi.name.replace(/\s*\([^)]*\)/g, '').split(/\s*(?:&|,)\s*|\s+[–—-]\s+/)[0].trim();
  const shortPoiName = basePoiName || poi.name;

  const sidePhrase =
    poi.side === 'BOTH'
      ? 'Both windows'
      : `Look ${poi.side === 'LEFT' ? 'Left' : 'Right'}${flight.seat ? ` (${flight.seat.code})` : ''}`;
  const timingPhrase = leadMinutes > 0 ? `in ${leadMinutes} min` : 'now';

  // Full 1-line landmark title (no 24-char mid-word chopping!) + clean 1-line body
  const title = `${dirArrow} ${shortPoiName}`;
  const firstClause = poi.photographyTip.split(/[.!?]/)[0].trim();
  const shortTip =
    firstClause.length > 64 ? `${firstClause.slice(0, 62).replace(/\s+\S*$/, '')}.` : `${firstClause}.`;
  const body = `${sidePhrase} ${timingPhrase} · ${shortTip}`;

  const base = import.meta.env.BASE_URL || '/';
  const iconUrl = new URL(`${base}pwa-192x192.png`, window.location.origin).toString();

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && 'showNotification' in reg) {
        await reg.showNotification(title, {
          body,
          icon: iconUrl,
          badge: iconUrl,
          tag: `poi-${flight.id}-${poi.id}`,
          data: { flightId: flight.id, poiId: poi.id },
        });
        return true;
      }
    }
    new Notification(title, {
      body,
      icon: iconUrl,
      tag: `poi-${flight.id}-${poi.id}`,
    });
    return true;
  } catch {
    return false;
  }
}
