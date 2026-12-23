import { get, set } from 'idb-keyval';
import type { FlightRecord, NotificationSettings } from '../types/flight';
import { parseFlightIsoTimestamp } from './flightTime';

const FLIGHTS_KEY = 'window_seat_flights_v3';
const NOTIF_KEY = 'window_seat_notifications_v1';
const MAP_PACKS_KEY = 'window_seat_map_packs_v1';

export interface OfflineMapPack {
  id: string;
  name: string;
  region: string;
  sizeLabel: string;
  fileUrl: string;
  downloaded: boolean;
  downloadedAt?: string;
}

const BASE = import.meta.env.BASE_URL || '/';

export const DEFAULT_MAP_PACKS: OfflineMapPack[] = [
  {
    id: 'global-110m',
    name: 'Global Flight Base (110m)',
    region: 'Worldwide coastlines, borders & great-circle grid',
    sizeLabel: '108 KB',
    fileUrl: `${BASE}maps/countries-110m.json`,
    downloaded: true,
    downloadedAt: '2026-12-14T09:00:00Z',
  },
  {
    id: 'global-50m',
    name: 'High-Detail Terrain & Fjords (50m)',
    region: 'Islands, fjords, peninsulas & regional bays',
    sizeLabel: '740 KB',
    fileUrl: `${BASE}maps/countries-50m.json`,
    downloaded: false,
  },
];

export async function loadSavedFlights(): Promise<FlightRecord[] | null> {
  try {
    const idbFlights = await get<FlightRecord[]>(FLIGHTS_KEY);
    if (idbFlights && Array.isArray(idbFlights) && idbFlights.length > 0) {
      return idbFlights;
    }
  } catch {
    // fallback to localStorage
  }
  try {
    const raw = localStorage.getItem(FLIGHTS_KEY);
    if (raw) return JSON.parse(raw) as FlightRecord[];
  } catch {
    // ignore
  }
  return null;
}

export async function persistFlights(flights: FlightRecord[]): Promise<void> {
  try {
    await set(FLIGHTS_KEY, flights);
  } catch {
    // ignore
  }
  try {
    localStorage.setItem(FLIGHTS_KEY, JSON.stringify(flights));
  } catch {
    // ignore
  }
}

export async function loadNotificationSettings(): Promise<NotificationSettings> {
  try {
    const saved = await get<NotificationSettings>(NOTIF_KEY);
    if (saved) return saved;
  } catch {
    // ignore
  }
  return {
    enabled: true,
    leadMinutes: 2,
    onlyMySide: true,
    auroraAlerts: true,
  };
}

export async function persistNotificationSettings(settings: NotificationSettings): Promise<void> {
  try {
    await set(NOTIF_KEY, settings);
  } catch {
    // ignore
  }
}

export async function loadMapPacks(): Promise<OfflineMapPack[]> {
  try {
    const packs = await get<OfflineMapPack[]>(MAP_PACKS_KEY);
    if (packs && packs.length > 0) return packs;
  } catch {
    // ignore
  }
  return DEFAULT_MAP_PACKS;
}

export async function persistMapPacks(packs: OfflineMapPack[]): Promise<void> {
  try {
    await set(MAP_PACKS_KEY, packs);
  } catch {
    // ignore
  }
}

export async function cacheMapAssetInIndexedDB(pack: OfflineMapPack): Promise<unknown> {
  const cacheKey = `window_seat_topo_${pack.id}`;
  const res = await fetch(pack.fileUrl);
  if (!res.ok) throw new Error(`Failed to fetch map pack (${res.status})`);
  const json = await res.json();
  await set(cacheKey, json);
  if ('caches' in window) {
    try {
      const cache = await caches.open('window-seat-offline-maps-v1');
      await cache.put(pack.fileUrl, new Response(JSON.stringify(json), { headers: { 'Content-Type': 'application/json' } }));
    } catch {
      // ignore Cache API restrictions if any
    }
  }
  return json;
}

export async function loadCachedTopology(preferHighRes: boolean): Promise<unknown | null> {
  const keys = preferHighRes
    ? ['window_seat_topo_global-50m', 'window_seat_topo_global-110m']
    : ['window_seat_topo_global-110m', 'window_seat_topo_global-50m'];

  for (const key of keys) {
    try {
      const cached = await get(key);
      if (cached) return cached;
    } catch {
      // ignore
    }
  }

  const urls = preferHighRes
    ? [`${BASE}maps/countries-50m.json`, `${BASE}maps/countries-110m.json`]
    : [`${BASE}maps/countries-110m.json`, `${BASE}maps/countries-50m.json`];

  for (const url of urls) {
    try {
      const res = await fetch(url);
      if (res.ok) {
        const json = await res.json();
        const id = url.includes('50m') ? 'global-50m' : 'global-110m';
        set(`window_seat_topo_${id}`, json).catch(() => undefined);
        return json;
      }
    } catch {
      // offline and not cached
    }
  }
  return null;
}

const PASSPORT_HISTORY_KEY = 'window_seat_passport_history_v1';
const OFFLINE_ROUTES_KEY = 'window_seat_offline_routes_v1';

export async function loadPassportHistory(): Promise<import('../types/flight').PassportHistoryEntry[]> {
  try {
    const idb = await get<import('../types/flight').PassportHistoryEntry[]>(PASSPORT_HISTORY_KEY);
    if (Array.isArray(idb)) return idb;
  } catch {
    // fallback
  }
  try {
    const raw = localStorage.getItem(PASSPORT_HISTORY_KEY);
    if (raw) return JSON.parse(raw) as import('../types/flight').PassportHistoryEntry[];
  } catch {
    // ignore
  }
  return [];
}

export async function recordPassportTrip(flight: FlightRecord): Promise<import('../types/flight').PassportHistoryEntry[]> {
  return archiveFlightsToPassport([flight]);
}

export async function archiveFlightsToPassport(
  flightsToArchive: FlightRecord[]
): Promise<import('../types/flight').PassportHistoryEntry[]> {
  try {
    const current = await loadPassportHistory();
    if (flightsToArchive.length === 0) return current;

    const byId = new Map<string, import('../types/flight').PassportHistoryEntry>();
    for (const item of current) {
      byId.set(item.flightId, item);
    }

    for (const flight of flightsToArchive) {
      // Never auto-archive Sample / Route Preview flights into Passport · Past Flights
      if (flight.isRoutePreview) continue;
      byId.set(flight.id, {
        flightId: flight.id,
        flightNumber: flight.flightNumber,
        airlineName: flight.airlineName,
        airlineCode: flight.airlineCode,
        brandColor: flight.brandColor,
        originIata: flight.origin.iata,
        originCity: flight.origin.city,
        destinationIata: flight.destination.iata,
        destinationCity: flight.destination.city,
        dateLabel: flight.dateLabel,
        departureLocalLabel: flight.departureLocalLabel,
        arrivalLocalLabel: flight.arrivalLocalLabel,
        distanceMiles: flight.distanceMiles,
        recordedAt: byId.get(flight.id)?.recordedAt ?? new Date().toISOString(),
        flightSnapshot: flight,
      });
    }

    const next = Array.from(byId.values())
      .sort(
        (a, b) =>
          (parseFlightIsoTimestamp(b.recordedAt) ?? 0) -
          (parseFlightIsoTimestamp(a.recordedAt) ?? 0)
      )
      .slice(0, 50);

    await set(PASSPORT_HISTORY_KEY, next).catch(() => undefined);
    try {
      localStorage.setItem(PASSPORT_HISTORY_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
    return next;
  } catch {
    return [];
  }
}

export async function removePassportEntry(
  flightId: string
): Promise<import('../types/flight').PassportHistoryEntry[]> {
  try {
    const current = await loadPassportHistory();
    const next = current.filter((item) => item.flightId !== flightId);
    await set(PASSPORT_HISTORY_KEY, next).catch(() => undefined);
    try {
      localStorage.setItem(PASSPORT_HISTORY_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
    return next;
  } catch {
    return [];
  }
}

export async function cacheFlightRouteOffline(flight: FlightRecord): Promise<void> {
  try {
    const existing = (await get<Record<string, FlightRecord>>(OFFLINE_ROUTES_KEY)) ?? {};
    existing[flight.id] = {
      ...flight,
      offlinePackDownloaded: true,
      offlinePackUpdatedAt: new Date().toISOString(),
    };
    await set(OFFLINE_ROUTES_KEY, existing).catch(() => undefined);
    try {
      localStorage.setItem(OFFLINE_ROUTES_KEY, JSON.stringify(existing));
    } catch {
      // ignore quota limits
    }
  } catch {
    // ignore
  }
}

export async function getCachedFlightRoute(flightId: string): Promise<FlightRecord | null> {
  try {
    const existing = await get<Record<string, FlightRecord>>(OFFLINE_ROUTES_KEY);
    if (existing?.[flightId]) return existing[flightId];
  } catch {
    // fallback
  }
  try {
    const raw = localStorage.getItem(OFFLINE_ROUTES_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, FlightRecord>;
      return parsed[flightId] ?? null;
    }
  } catch {
    // ignore
  }
  return null;
}

