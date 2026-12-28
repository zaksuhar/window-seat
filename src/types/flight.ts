export type WindowSide = 'LEFT' | 'RIGHT' | 'BOTH';

export type CabinSeatPosition =
  | 'left-window'
  | 'left-middle'
  | 'left-aisle'
  | 'center-left-aisle'
  | 'center-middle'
  | 'center-right-aisle'
  | 'right-aisle'
  | 'right-middle'
  | 'right-window'
  | 'window'
  | 'middle'
  | 'aisle';

export interface SeatAssignment {
  code: string;
  side: 'LEFT' | 'RIGHT';
  row: number;
  letter: string;
  seatPosition?: CabinSeatPosition;
  seatPositionLabel?: string;
  confirmedBeforeTakeoff: boolean;
}

export interface AirportInfo {
  iata: string;
  icao: string;
  name: string;
  city: string;
  country: string;
  lat: number;
  lon: number;
  terminal?: string;
  gate?: string;
  baggageClaim?: string;
  timezone: string;
}

export interface ScenicPOI {
  id: string;
  name: string;
  category:
    | 'Mountain'
    | 'Coastline'
    | 'Skyline'
    | 'Glacier'
    | 'Volcano'
    | 'Canyon'
    | 'Aurora'
    | 'Island'
    | 'Waterway'
    | 'Monument';
  side: WindowSide;
  lat: number;
  lon: number;
  progressPct: number;
  etaMinutes: number;
  visibilityWindowMin: number;
  distanceNm: number;
  elevationFt?: number;
  summary: string;
  photographyTip: string;
  altitudeNote?: string;
  thumbnailUrl?: string;
  wikiTitle?: string;
  litAtNight?: boolean;
  sourceTag: 'FlightAware Corridor' | 'Flight Deck Scenic' | 'Flighty Terrain' | 'Corridor Analysis';
}

export type LightingCondition = 'daylight' | 'twilight' | 'night';
export type LightingOverride = 'auto' | LightingCondition;
export type WeatherOverride = 'auto' | 'clear' | 'cloudy' | 'rain';

export interface PassportHistoryEntry {
  flightId: string;
  flightNumber: string;
  airlineName?: string;
  airlineCode?: string;
  brandColor?: string;
  originIata: string;
  originCity?: string;
  destinationIata: string;
  destinationCity?: string;
  dateLabel: string;
  departureLocalLabel?: string;
  arrivalLocalLabel?: string;
  distanceMiles: number;
  recordedAt: string;
  flightSnapshot?: FlightRecord;
}

export interface RouteOverview {
  generalSummary: string;
  leftSideSummary: string;
  rightSideSummary: string;
  leftRating: number;
  rightRating: number;
  recommendedSide: 'LEFT' | 'RIGHT';
  recommendationReason: string;
  sunlightNote: string;
  bestMomentTitle: string;
  generatedAt: string;
  topReasons?: Array<{ label: string; timeLabel: string; side: 'LEFT' | 'RIGHT' }>;
  runwayNote?: string;
  runwayConfidence?: 'High' | 'Medium' | 'Estimate';
  limitedData?: boolean;
}

export interface FlightWaypoint {
  lat: number;
  lon: number;
  label?: string;
}

export interface TrustedSource {
  title: string;
  url: string;
}

export interface FlightRecord {
  id: string;
  flightNumber: string;
  airlineName: string;
  airlineCode: string;
  brandColor: string;
  aircraftType: string;
  aircraftCode: string;
  registration?: string;
  isRoutePreview?: boolean;
  origin: AirportInfo;
  destination: AirportInfo;
  departureTimeISO: string;
  arrivalTimeISO: string;
  departureLocalLabel: string;
  arrivalLocalLabel: string;
  dateLabel: string;
  daysUntil: number;
  durationMinutes: number;
  distanceMiles: number;
  cruiseAltitudeFt: number;
  cruiseSpeedMph: number;
  bookingCode?: string;
  status: 'Scheduled' | 'Boarding' | 'In Flight' | 'Landed';
  delayIndex?: string;
  airwaySummary?: string;
  howWeKnow?: string;
  trustedSources?: TrustedSource[];
  seat: SeatAssignment | null;
  waypoints: FlightWaypoint[];
  pois: ScenicPOI[];
  aiOverview: RouteOverview;
  offlinePackDownloaded?: boolean;
  offlinePackUpdatedAt?: string;
  alertsEnabled?: boolean;
}

export interface NotificationSettings {
  enabled: boolean;
  leadMinutes: 0 | 2 | 5 | 10;
  onlyMySide: boolean;
  auroraAlerts: boolean;
  checkInReminder?: boolean;
  offlineCacheReminder?: boolean;
  takeoffSyncAlert?: boolean;
  goldenHourAlert?: boolean;
  finalApproachAlert?: boolean;
}
