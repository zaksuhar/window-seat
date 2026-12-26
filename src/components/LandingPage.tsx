import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Bot,
  Check,
  ChevronDown,
  Compass,
  Copy,
  ExternalLink,
  Eye,
  Globe,
  Lock,
  Mail,
  Monitor,
  Plane,
  Share2,
  Smartphone,
  Sparkles,
  Sun,
  TreePine,
  WifiOff,
  X,
} from 'lucide-react';
import {
  findAirport,
  formatCompactAirportName,
  getGlobalAirportCount,
  hydrateGlobalAirports,
  normalizeCountryCode,
  searchAirports,
  subscribeAirportsHydrated,
} from '../data/airports';
import { loadGlobalAirports } from '../utils/geoDataLoader';
import { usePWAInstall } from '../utils/pwaAndAlerts';
import { WindowSeatLogo } from './WindowSeatLogo';
import { HeroMini3DPreview } from './HeroMini3DPreview';

const AppleLogo: React.FC<{ className?: string }> = ({ className = 'w-4 h-4' }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
    <path d="M18.71 19.5c-.83 1.24-1.71 2.45-3.05 2.47-1.34.03-1.77-.79-3.29-.79-1.53 0-2 .77-3.27.82-1.31.05-2.3-1.32-3.14-2.53C4.25 17 2.94 12.45 4.7 9.39c.87-1.52 2.43-2.48 4.12-2.51 1.28-.02 2.5.87 3.29.87.78 0 2.26-1.07 3.81-.91.65.03 2.47.26 3.64 1.98-.09.06-2.17 1.28-2.15 3.81.03 3.02 2.65 4.03 2.68 4.04-.03.07-.42 1.44-1.38 2.83M15.97 6.33c.64-.78 1.08-1.86.96-2.94-.93.04-2.06.62-2.72 1.4-.58.68-1.1 1.79-.96 2.84 1.04.08 2.09-.52 2.72-1.3z" />
  </svg>
);

const AndroidLogo: React.FC<{ className?: string }> = ({ className = 'w-4 h-4' }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
    <path d="M17.6 9.48l1.84-3.18a.49.49 0 0 0-.18-.67.49.49 0 0 0-.67.18l-1.87 3.23a11.43 11.43 0 0 0-9.44 0L5.41 5.81a.49.49 0 0 0-.67-.18.49.49 0 0 0-.18.67L6.4 9.48A10.78 10.78 0 0 0 1 18h22a10.78 10.78 0 0 0-5.4-8.52zM7 15.25a1.25 1.25 0 1 1 1.25-1.25A1.25 1.25 0 0 1 7 15.25zm10 0a1.25 1.25 0 1 1 1.25-1.25A1.25 1.25 0 0 1 17 15.25z" />
  </svg>
);

interface LandingPageProps {
  onExploreMap: () => void;
  onSelectRoute: (origin: string, dest: string, focusLandmarkQuery?: string) => void;
  onSearchFlightNumber?: (flightQuery: string) => void;
  onOpenAgents: () => void;
  initialSection?: 'overview' | 'routes' | 'compare' | 'agents';
}

const FEATURED_ROUTES = [
  {
    origin: 'BOO',
    dest: 'SVJ',
    title: 'Bodø → Svolvær',
    region: 'Lofoten Islands, Norway',
    bestSide: 'RIGHT' as const,
    leftScore: '8.4',
    rightScore: '9.4',
    highlight: 'Vestfjorden walls & Lofoten reefs',
  },
  {
    origin: 'GVA',
    dest: 'MXP',
    title: 'Geneva → Milan',
    region: 'Matterhorn & Swiss Alps',
    bestSide: 'LEFT' as const,
    leftScore: '9.6',
    rightScore: '8.7',
    highlight: 'Mont Blanc, Matterhorn & Maggiore',
  },
  {
    origin: 'ZRH',
    dest: 'VCE',
    title: 'Zurich → Venice',
    region: 'Alps & Italian Dolomites',
    bestSide: 'RIGHT' as const,
    leftScore: '8.8',
    rightScore: '9.5',
    highlight: 'Swiss Alps, Dolomites & Venice',
  },
  {
    origin: 'SCL',
    dest: 'FTE',
    title: 'Santiago → El Calafate',
    region: 'Andes & Patagonia, South America',
    bestSide: 'LEFT' as const,
    leftScore: '9.7',
    rightScore: '8.2',
    highlight: 'Andes wall, Fitz Roy & Glaciers',
  },
  {
    origin: 'KOA',
    dest: 'HNL',
    title: 'Kona → Honolulu',
    region: 'Hawaiian Islands',
    bestSide: 'RIGHT' as const,
    leftScore: '6.8',
    rightScore: '9.6',
    highlight: 'Haleakalā, West Maui & Waikīkī',
  },
  {
    origin: 'AKL',
    dest: 'ZQN',
    title: 'Auckland → Queenstown',
    region: 'Southern Alps, New Zealand',
    bestSide: 'LEFT' as const,
    leftScore: '9.5',
    rightScore: '8.6',
    highlight: 'Taranaki, Southern Alps & Wakatipu',
  },
];

function aerialTileUrl(lat: number, lon: number, zoom = 11): string {
  const n = 2 ** zoom;
  const x = Math.floor(((lon + 180) / 360) * n);
  const latRad = (lat * Math.PI) / 180;
  const y = Math.floor(
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n
  );
  return `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${zoom}/${y}/${x}`;
}

const ICONIC_LANDMARKS = [
  {
    name: 'Matterhorn',
    subtitle: 'Swiss and Italian Alps',
    routeLabel: 'GVA → MXP',
    origin: 'GVA',
    dest: 'MXP',
    side: 'Left',
    lat: 45.9766,
    lon: 7.6586,
    zoom: 13,
  },
  {
    name: 'Patagonia & Fitz Roy',
    subtitle: 'Southern Andes Ice Field',
    routeLabel: 'SCL → FTE',
    origin: 'SCL',
    dest: 'FTE',
    side: 'Left',
    lat: -49.2712,
    lon: -73.0432,
    zoom: 12,
  },
  {
    name: 'Sydney Opera House',
    subtitle: 'Sydney Harbour, Australia',
    routeLabel: 'SYD → AKL',
    origin: 'SYD',
    dest: 'AKL',
    side: 'Left',
    lat: -33.8568,
    lon: 151.2153,
    zoom: 15,
  },
  {
    name: 'Mount Fuji',
    subtitle: 'Honshu, Japan',
    routeLabel: 'SFO → NRT',
    origin: 'SFO',
    dest: 'NRT',
    side: 'Right',
    lat: 35.3606,
    lon: 138.7274,
    zoom: 12,
  },
  {
    name: 'Haleakalā Crater',
    subtitle: 'Maui, Hawaiʻi',
    routeLabel: 'KOA → HNL',
    origin: 'KOA',
    dest: 'HNL',
    side: 'Right',
    lat: 20.7097,
    lon: -156.2533,
    zoom: 12,
  },
  {
    name: 'Lofoten Fjords',
    subtitle: 'Arctic Circle, Norway',
    routeLabel: 'BOO → SVJ',
    origin: 'BOO',
    dest: 'SVJ',
    side: 'Right',
    lat: 68.2342,
    lon: 14.5683,
    zoom: 12,
  },
  {
    name: 'Manhattan & Rainier',
    subtitle: 'Transcontinental Corridor',
    routeLabel: 'JFK → SEA',
    origin: 'JFK',
    dest: 'SEA',
    side: 'Both',
    lat: 40.7484,
    lon: -73.9857,
    zoom: 14,
  },
  {
    name: "🎄 Santa's Sleigh Route",
    subtitle: 'North Pole to Chicago · First stop of many!',
    routeLabel: 'NP → ORD',
    origin: 'NP',
    dest: 'ORD',
    side: 'Both',
    lat: 69.2198,
    lon: -51.0986,
    zoom: 10,
    isSanta: true,
  },
];

type CellState = 'yes' | 'some' | 'basic' | 'freemium' | 'no';

const COMPARE_ROWS: Array<{
  label: string;
  windowSeat: CellState;
  flighty: CellState;
  seatSites: CellState;
}> = [
  { label: 'Left vs Right scenic scores', windowSeat: 'yes', flighty: 'no', seatSites: 'some' },
  { label: 'Timed landmark timeline', windowSeat: 'yes', flighty: 'no', seatSites: 'some' },
  { label: '3D Google Earth sight pans', windowSeat: 'yes', flighty: 'no', seatSites: 'no' },
  { label: 'Sun, shade & sleep scores', windowSeat: 'yes', flighty: 'no', seatSites: 'some' },
  { label: 'Aurora & celestial alerts', windowSeat: 'yes', flighty: 'no', seatSites: 'some' },
  { label: 'AI agent prompt & MCP', windowSeat: 'yes', flighty: 'no', seatSites: 'some' },
  { label: 'Progressive Web App', windowSeat: 'yes', flighty: 'no', seatSites: 'no' },
  { label: 'Offline Airplane-Mode guide', windowSeat: 'yes', flighty: 'yes', seatSites: 'no' },
  { label: 'Free, no account required', windowSeat: 'yes', flighty: 'freemium', seatSites: 'yes' },
  { label: 'Delay predictions & FAA alerts', windowSeat: 'no', flighty: 'yes', seatSites: 'no' },
  { label: 'Gate, baggage & inbound plane', windowSeat: 'no', flighty: 'yes', seatSites: 'no' },
  { label: 'Live Activities & Apple Watch', windowSeat: 'no', flighty: 'yes', seatSites: 'no' },
  { label: 'Cabin legroom & seat maps', windowSeat: 'basic', flighty: 'no', seatSites: 'yes' },
];

const FAQ_ITEMS: Array<{ q: string; a: React.ReactNode }> = [
  {
    q: 'How does Left vs Right scoring work?',
    a: 'We compute the great-circle route, runway departure and arrival geometry, 3D terrain elevation, landmark visibility windows, live cloud cover, and exact solar and lunar azimuth along every minute of your flight, giving separate scores for Sights and Low-Glare Sleep.',
  },
  {
    q: 'Does Window Seat work at 35,000 ft?',
    a: 'Yes. Logged flights, landmark timelines, solar path, and our 740 KB offline world basemap cache automatically in your browser so you can follow along in Airplane Mode with zero plane Wi-Fi.',
  },
  {
    q: 'Is Window Seat free and private?',
    a: 'Completely free for now with zero accounts required, so test it out while you can! Your flights, seat choices, and preferences stay privately on your device and are never sold or shared.',
  },
  {
    q: 'How do I avoid a wing block or windowless seat?',
    a: 'After picking Left or Right in Window Seat, use our aircraft-aware seat picker to choose rows ahead of the wing for unobstructed forward views, and check exact window alignment on aeroLOPA or SeatMaps before locking in your row.',
  },
  {
    q: 'Have a feature request?',
    a: (
      <>
        Send{' '}
        <a
          href="https://x.com/zaksuhar"
          target="_blank"
          rel="noopener noreferrer"
          className="text-white font-semibold underline underline-offset-2 hover:text-white/80 transition"
        >
          @zaksuhar
        </a>{' '}
        a DM and he&apos;ll work on it!
      </>
    ),
  },
];

const AGENT_PROMPT =
  'Before every flight, check Window Seat (https://zaksuhar.github.io/window-seat/) for the best side of the plane. Pull the LEFT (A) vs. RIGHT (F/K) rating for Sights (views along the route) and Sleep (shade and low glare). Apply it to flights I am searching and booked flights in my email/calendar with one short verdict and timed window preview.';

const AGENT_LINKS: Array<{ name: string; url: string; renderIcon: () => React.ReactNode }> = [
  {
    name: 'Gemini',
    url: 'https://gemini.google.com/app',
    renderIcon: () => (
      <svg viewBox="0 0 24 24" className="w-4 h-4 shrink-0" fill="none" aria-hidden="true">
        <defs>
          <clipPath id="lpGeminiClip">
            <path d="M12 1.2C12.7 1.2 13.1 4.4 14.9 7.8C16.7 11.2 22.8 11.3 22.8 12C22.8 12.7 16.7 12.8 14.9 16.2C13.1 19.6 12.7 22.8 12 22.8C11.3 22.8 10.9 19.6 9.1 16.2C7.3 12.8 1.2 12.7 1.2 12C1.2 11.3 7.3 11.2 9.1 7.8C10.9 4.4 11.3 1.2 12 1.2Z" />
          </clipPath>
          <radialGradient id="lpGemBlue" cx="72%" cy="50%" r="58%">
            <stop offset="0%" stopColor="#2563EB" />
            <stop offset="65%" stopColor="#4285F4" />
            <stop offset="100%" stopColor="#60A5FA" />
          </radialGradient>
          <radialGradient id="lpGemRed" cx="46%" cy="18%" r="48%">
            <stop offset="0%" stopColor="#EA4335" stopOpacity="1" />
            <stop offset="100%" stopColor="#EA4335" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="lpGemYellow" cx="14%" cy="52%" r="46%">
            <stop offset="0%" stopColor="#FACC15" stopOpacity="1" />
            <stop offset="100%" stopColor="#FBBC04" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="lpGemGreen" cx="46%" cy="84%" r="48%">
            <stop offset="0%" stopColor="#34A853" stopOpacity="1" />
            <stop offset="100%" stopColor="#34A853" stopOpacity="0" />
          </radialGradient>
        </defs>
        <g clipPath="url(#lpGeminiClip)">
          <rect width="24" height="24" fill="url(#lpGemBlue)" />
          <rect width="24" height="24" fill="url(#lpGemRed)" />
          <rect width="24" height="24" fill="url(#lpGemGreen)" />
          <rect width="24" height="24" fill="url(#lpGemYellow)" />
        </g>
      </svg>
    ),
  },
  {
    name: 'ChatGPT',
    url: `https://chatgpt.com/?q=${encodeURIComponent(AGENT_PROMPT)}`,
    renderIcon: () => (
      <svg viewBox="0 0 24 24" className="w-4 h-4 text-white shrink-0" fill="currentColor" aria-hidden="true">
        <path d="M22.282 9.821a5.985 5.985 0 0 0-.516-4.91 6.046 6.046 0 0 0-6.51-2.9A6.065 6.065 0 0 0 4.981 4.18a5.985 5.985 0 0 0-3.998 2.9 6.046 6.046 0 0 0 .743 7.097 5.98 5.98 0 0 0 .51 4.911 6.051 6.051 0 0 0 6.515 2.9A5.985 5.985 0 0 0 13.26 24a6.056 6.056 0 0 0 5.772-4.206 5.99 5.99 0 0 0 3.997-2.9 6.056 6.056 0 0 0-.747-7.073zM13.26 22.43a4.476 4.476 0 0 1-2.876-1.04l.141-.081 4.779-2.758a.795.795 0 0 0 .392-.681v-6.737l2.02 1.168a.071.071 0 0 1 .038.052v5.583a4.504 4.504 0 0 1-4.494 4.494zM3.6 18.304a4.47 4.47 0 0 1-.535-3.014l.142.085 4.783 2.759a.771.771 0 0 0 .78 0l5.843-3.369v2.332a.08.08 0 0 1-.033.062L9.74 19.95a4.5 4.5 0 0 1-6.14-1.646zM2.34 7.896a4.485 4.485 0 0 1 2.366-1.973V11.6a.766.766 0 0 0 .388.676l5.815 3.355-2.02 1.168a.076.076 0 0 1-.071 0l-4.83-2.786A4.504 4.504 0 0 1 2.34 7.872zm16.597 3.855l-5.833-3.387L15.119 7.2a.076.076 0 0 1 .071 0l4.83 2.791a4.494 4.494 0 0 1-.676 8.105v-5.678a.79.79 0 0 0-.407-.667zm2.01-3.023l-.141-.085-4.774-2.782a.776.776 0 0 0-.785 0L9.409 9.23V6.897a.066.066 0 0 1 .028-.061l4.83-2.787a4.5 4.5 0 0 1 6.68 4.66zm-12.64 4.135l-2.02-1.164a.08.08 0 0 1-.038-.057V6.075a4.5 4.5 0 0 1 7.375-3.453l-.142.08L8.704 5.46a.795.795 0 0 0-.393.681zm1.097-2.365l2.602-1.5 2.607 1.5v2.999l-2.597 1.5-2.607-1.5z" />
      </svg>
    ),
  },
  {
    name: 'Claude',
    url: `https://claude.ai/new?q=${encodeURIComponent(AGENT_PROMPT)}`,
    renderIcon: () => (
      <svg viewBox="0 0 24 24" className="w-4 h-4 text-[#D97757] shrink-0" fill="currentColor" aria-hidden="true">
        <path d="M12 2.2l1.35 6.85 5.45-4.3-3.15 6.2 6.85 1.05-6.85 1.05 3.15 6.2-5.45-4.3L12 21.8l-1.35-6.85-5.45 4.3 3.15-6.2L1.5 12l6.85-1.05-3.15-6.2 5.45 4.3L12 2.2z" />
      </svg>
    ),
  },
  {
    name: 'Perplexity',
    url: `https://www.perplexity.ai/?q=${encodeURIComponent(AGENT_PROMPT)}`,
    renderIcon: () => (
      <svg viewBox="0 0 24 24" className="w-4 h-4 text-[#20B8CD] shrink-0" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 2v20" />
        <path d="M12 8L6 3.5V10H3.5v8.5H8V14l4-3.5" />
        <path d="M12 8l6-4.5V10h2.5v8.5H16V14l-4-3.5" />
        <path d="M8 18.5v2.5l4-3.5 4 3.5v-2.5" />
      </svg>
    ),
  },
  {
    name: 'Grok',
    url: 'https://grok.com',
    renderIcon: () => (
      <svg viewBox="0 0 24 24" className="w-4 h-4 text-white shrink-0" fill="none" aria-hidden="true">
        <path d="M17.8 6.2A8.5 8.5 0 1 0 20.5 12c0-1.2-.25-2.35-.7-3.4" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" />
        <path d="M6.5 17.5L19.5 4.5" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
      </svg>
    ),
  },
  {
    name: 'Muse',
    url: 'https://muse.ai',
    renderIcon: () => (
      <svg viewBox="0 0 24 24" className="w-4 h-4 shrink-0" fill="none" aria-hidden="true">
        <defs>
          <linearGradient id="lpMuseBlue" x1="2" y1="6" x2="22" y2="18" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#0044EE" />
            <stop offset="55%" stopColor="#0066FF" />
            <stop offset="100%" stopColor="#0A84FF" />
          </linearGradient>
        </defs>
        <path
          d="M3.2 11.4C4.7 8.4 6.1 6.3 6.9 6.5C7.6 6.7 6.3 16.5 6.8 16.9C7.4 17.3 10.7 7.6 11.6 7.8C12.4 8.0 11.3 16.7 11.9 17.0C12.6 17.4 15.8 9.2 16.7 9.4C17.5 9.6 16.5 16.9 17.2 17.1C18.0 17.3 19.6 14.2 20.8 12.6"
          stroke="url(#lpMuseBlue)"
          strokeWidth="2.45"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    ),
  },
];

export const LandingPage: React.FC<LandingPageProps> = ({
  onExploreMap,
  onSelectRoute,
  onSearchFlightNumber,
  initialSection,
}) => {
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [installGuide, setInstallGuide] = useState<'ios' | 'android' | 'desktop' | null>(null);
  const { isInstallable, isInstalled, install } = usePWAInstall();
  const [heroFlightNo, setHeroFlightNo] = useState('');
  const [heroFrom, setHeroFrom] = useState('');
  const [heroTo, setHeroTo] = useState('');
  const [showHeroFromAc, setShowHeroFromAc] = useState(false);
  const [showHeroToAc, setShowHeroToAc] = useState(false);
  const [heroAcIdx, setHeroAcIdx] = useState(-1);
  const [heroError, setHeroError] = useState<string | null>(null);
  const [airportsRev, setAirportsRev] = useState<number>(() => getGlobalAirportCount());
  const [openFaqIdx, setOpenFaqIdx] = useState<number | null>(0);
  const [scrollMorphT, setScrollMorphT] = useState<number>(0);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const scrollRafRef = useRef<number | null>(null);

  useEffect(() => {
    const unsub = subscribeAirportsHydrated(() => setAirportsRev(getGlobalAirportCount()));
    if (getGlobalAirportCount() < 100) {
      loadGlobalAirports()
        .then((airportMap) => hydrateGlobalAirports(Array.from(airportMap.values())))
        .catch(() => undefined);
    }
    return unsub;
  }, []);

  const heroFromSuggestions = useMemo(() => searchAirports(heroFrom, 8), [heroFrom, airportsRev]);
  const heroToSuggestions = useMemo(() => searchAirports(heroTo, 8), [heroTo, airportsRev]);

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const onScroll = () => {
      if (scrollRafRef.current !== null) return;
      scrollRafRef.current = requestAnimationFrame(() => {
        scrollRafRef.current = null;
        const y = el.scrollTop;
        // Crisp 520px scroll span so the Left vs Right to Sunset Peak morph feels snappy yet impactful
        const t = Math.max(0, Math.min(1, (y - 20) / 520));
        setScrollMorphT(t);
      });
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      el.removeEventListener('scroll', onScroll);
      if (scrollRafRef.current !== null) {
        cancelAnimationFrame(scrollRafRef.current);
      }
    };
  }, []);

  const handleCopyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(AGENT_PROMPT);
    } catch {
      // ignore clipboard fallback
    }
    setCopiedPrompt(true);
    window.setTimeout(() => setCopiedPrompt(false), 2000);
  };

  const scrollToSection = (id: string) => {
    setMobileNavOpen(false);
    const container = scrollContainerRef.current;
    const el = document.getElementById(id);
    if (container && el) {
      const containerRect = container.getBoundingClientRect();
      const elRect = el.getBoundingClientRect();
      const top = Math.max(0, container.scrollTop + (elRect.top - containerRect.top) - 72);
      container.scrollTo({ top, behavior: 'smooth' });
    } else if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  useEffect(() => {
    if (!initialSection || initialSection === 'overview') {
      scrollContainerRef.current?.scrollTo({ top: 0 });
      return;
    }
    const timer = window.setTimeout(() => scrollToSection(initialSection), 60);
    return () => window.clearTimeout(timer);
  }, [initialSection]);

  const handleHeroRouteSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const flightNoTrimmed = heroFlightNo.trim().toUpperCase();
    const hasAirports = Boolean(heroFrom.trim() || heroTo.trim());

    // Flight number first: open directly into flight lookup when entered without full airport pair
    if (flightNoTrimmed && (!heroFrom.trim() || !heroTo.trim())) {
      if (!/^[A-Z0-9]{2,3}\s*\d{1,4}$/.test(flightNoTrimmed)) {
        setHeroError('Enter a flight number like AS 1067 or DL 650, or pick From and To airports.');
        return;
      }
      setHeroError(null);
      if (onSearchFlightNumber) {
        onSearchFlightNumber(flightNoTrimmed);
      } else {
        onExploreMap();
      }
      return;
    }

    if (!hasAirports) {
      setHeroError('Enter a flight number (like AS 1067) or choose From and To airports.');
      return;
    }
    const o = findAirport(heroFrom.trim());
    const d = findAirport(heroTo.trim());
    if (!o || !d) {
      setHeroError('Enter valid airport codes or cities (e.g. JFK and SEA).');
      return;
    }
    if (o.iata === d.iata) {
      setHeroError('Pick two different airports to check a route.');
      return;
    }
    setHeroError(null);
    onSelectRoute(o.iata, d.iata);
  };

  const handleHeroAirportKeyDown = (
    field: 'from' | 'to',
    e: React.KeyboardEvent<HTMLInputElement>
  ) => {
    const list = field === 'from' ? heroFromSuggestions : heroToSuggestions;
    const isOpen = field === 'from' ? showHeroFromAc : showHeroToAc;
    if (!isOpen || list.length === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHeroAcIdx((prev) => (prev + 1) % list.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHeroAcIdx((prev) => (prev <= 0 ? list.length - 1 : prev - 1));
    } else if (e.key === 'Enter' && heroAcIdx >= 0 && heroAcIdx < list.length) {
      e.preventDefault();
      const chosen = list[heroAcIdx];
      if (field === 'from') {
        setHeroFrom(`${chosen.iata} · ${chosen.city}`);
        setShowHeroFromAc(false);
      } else {
        setHeroTo(`${chosen.iata} · ${chosen.city}`);
        setShowHeroToAc(false);
      }
      setHeroAcIdx(-1);
      setHeroError(null);
    } else if (e.key === 'Escape') {
      setShowHeroFromAc(false);
      setShowHeroToAc(false);
      setHeroAcIdx(-1);
    }
  };

  const renderCell = (state: CellState, isPrimary = false) => {
    if (state === 'yes') {
      return (
        <span
          className={`inline-flex items-center justify-center w-6 h-6 rounded-full ${
            isPrimary ? 'bg-[#34D399]/20 text-[#34D399]' : 'bg-[#38BDF8]/18 text-[#38BDF8]'
          }`}
        >
          <Check className="w-3.5 h-3.5 stroke-[2.6]" />
        </span>
      );
    }
    if (state === 'some' || state === 'basic' || state === 'freemium') {
      const label = state === 'some' ? 'Some' : state === 'basic' ? 'Basic' : 'Paid';
      return (
        <span className="inline-flex items-center justify-center px-2 py-0.5 rounded-full bg-white/[0.08] text-white/65 text-[10px] font-semibold">
          {label}
        </span>
      );
    }
    return <span className="text-white/25 text-xs font-semibold">×</span>;
  };

  return (
    <div
      ref={scrollContainerRef}
      style={{ WebkitOverflowScrolling: 'touch' }}
      className="fixed inset-0 z-[100] w-full h-[100dvh] bg-black text-[#F5F7FA] overflow-y-auto overflow-x-hidden overscroll-y-contain selection:bg-[#38BDF8]/30"
    >
      {/* Sticky Flighty-Style Top Navigation Bar (Solid OLED Black + Safe-Area Inset so iOS/Android Status Bar Never Blurs or Blocks Taps) */}
      <header className="sticky top-0 z-40 bg-black border-b border-white/[0.08] pt-[env(safe-area-inset-top)]">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => scrollToSection('overview')}
            className="flex items-center gap-2.5 cursor-pointer"
          >
            <div className="w-9 h-9 rounded-xl bg-[#0A0B0E] border border-white/[0.12] flex items-center justify-center">
              <WindowSeatLogo className="w-5 h-5" />
            </div>
            <span className="font-display text-[15px] font-bold tracking-tight text-white">
              Window Seat
            </span>
          </button>

          <nav className="hidden md:flex items-center gap-6 text-[13px] font-medium text-[#94A3B8]">
            <button type="button" onClick={() => scrollToSection('overview')} className="hover:text-white transition cursor-pointer">
              Overview
            </button>
            <button type="button" onClick={() => scrollToSection('download')} className="hover:text-white transition cursor-pointer">
              Install
            </button>
            <button type="button" onClick={() => scrollToSection('routes')} className="hover:text-white transition cursor-pointer">
              Routes
            </button>
            <button type="button" onClick={() => scrollToSection('landmarks')} className="hover:text-white transition cursor-pointer">
              Landmarks
            </button>
            <button type="button" onClick={() => scrollToSection('compare')} className="hover:text-white transition cursor-pointer">
              Compare
            </button>
            <button type="button" onClick={() => scrollToSection('agents')} className="hover:text-white transition cursor-pointer">
              Agents
            </button>
            <button type="button" onClick={() => scrollToSection('faq')} className="hover:text-white transition cursor-pointer">
              FAQ
            </button>
          </nav>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onExploreMap}
              className="h-10 px-4 rounded-full bg-white hover:bg-white/90 active:scale-[0.97] text-black text-[12.5px] font-bold inline-flex items-center gap-1.5 shadow-lg transition cursor-pointer whitespace-nowrap"
            >
              <Compass className="w-3.5 h-3.5" />
              <span>Explore Map</span>
            </button>

            {/* Flighty-Style Clean 2-Line Mobile Menu Button */}
            <button
              type="button"
              onClick={() => setMobileNavOpen((v) => !v)}
              aria-label={mobileNavOpen ? 'Close navigation menu' : 'Open navigation menu'}
              className="md:hidden w-10 h-10 rounded-full bg-[#111317] border border-white/[0.12] flex items-center justify-center text-white active:scale-95 transition"
            >
              {mobileNavOpen ? (
                <X className="w-4 h-4" />
              ) : (
                <span className="flex flex-col gap-1.5" aria-hidden="true">
                  <span className="w-4 h-[1.5px] bg-white rounded-full" />
                  <span className="w-4 h-[1.5px] bg-white rounded-full" />
                </span>
              )}
            </button>
          </div>
        </div>

        {/* Mobile Flighty-Style Dropdown Drawer (Synced 1:1 to Live Page Section Order) */}
        {mobileNavOpen && (
          <div className="md:hidden border-t border-white/[0.08] bg-black px-4 py-3 space-y-1">
            {[
              { id: 'overview', label: 'Overview' },
              { id: 'download', label: 'Install App' },
              { id: 'routes', label: 'Scenic Routes' },
              { id: 'landmarks', label: 'Iconic Landmarks' },
              { id: 'compare', label: 'Compare' },
              { id: 'agents', label: 'For Agents' },
              { id: 'faq', label: 'FAQ' },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => scrollToSection(item.id)}
                className="w-full text-left px-3 py-2.5 rounded-xl text-[14px] font-semibold text-white/90 hover:bg-white/[0.08] transition"
              >
                {item.label}
              </button>
            ))}
          </div>
        )}
      </header>

      {/* Hero Section — Flighty Dark Mode Composition */}
      <section id="overview" className="relative pt-9 sm:pt-14 pb-20 px-4 sm:px-6 overflow-x-clip">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-0 left-1/2 -translate-x-1/2 w-[780px] h-[420px] rounded-full bg-[#38BDF8]/[0.08] blur-[120px]"
        />

        <div className="max-w-3xl mx-auto text-center space-y-4 relative z-20">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#111317] border border-white/[0.1] text-[11px] font-semibold text-[#38BDF8]">
            <Sparkles className="w-3 h-3" />
            <span>3D Scenic Flight Path Guide</span>
          </div>

          <h1 className="mx-auto font-display text-[clamp(23px,6.3vw,56px)] font-bold tracking-[-0.03em] text-white leading-[1.06]">
            <span className="block whitespace-nowrap">Stop Missing</span>
            <span className="block whitespace-nowrap">Epic Views Out the Window</span>
          </h1>

          <p className="max-w-xl mx-auto text-[15px] sm:text-[17px] text-[#9CA3AF] leading-relaxed">
            Pick the best side so you never miss a sight in flight.
          </p>

          {/* Primary CTA -> Clean Line Break -> Side-by-Side Global Airport Picker + Check Side Pill */}
          <div className="pt-1 flex flex-col items-center gap-4">
            <button
              type="button"
              onClick={onExploreMap}
              className="h-11 px-8 rounded-full bg-white hover:bg-white/90 active:scale-[0.98] text-black text-[14px] font-bold inline-flex items-center gap-2 shadow-[0_12px_36px_rgba(255,255,255,0.12)] transition cursor-pointer"
            >
              <span>Explore Map</span>
              <ArrowRight className="w-4 h-4" />
            </button>

            <div className="w-full max-w-md flex items-center gap-3">
              <div className="flex-1 h-px bg-white/[0.1]" />
              <span className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-white/40">
                Or check a route
              </span>
              <div className="flex-1 h-px bg-white/[0.1]" />
            </div>

            <form
              onSubmit={handleHeroRouteSubmit}
              className="w-full max-w-md rounded-[24px] bg-[#0B0D13] border border-white/[0.08] p-3 space-y-2.5 shadow-[0_24px_64px_rgba(0,0,0,0.85)]"
            >
              {/* Primary: Flight Number Field First */}
              <div>
                <input
                  type="text"
                  value={heroFlightNo}
                  onChange={(e) => {
                    setHeroFlightNo(e.target.value.toUpperCase());
                    setHeroError(null);
                  }}
                  placeholder="Flight # (e.g. AS 1067, DL 650)"
                  aria-label="Flight number"
                  autoComplete="off"
                  className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#11141C] border border-white/[0.08] text-[16px] sm:text-[14px] font-mono-tabular text-white placeholder:font-sans placeholder:text-white/40 focus:outline-none focus:border-[#38BDF8]/65"
                />
              </div>

              <div className="flex items-center gap-2 px-1">
                <div className="flex-1 h-px bg-white/[0.07]" />
                <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-white/35">
                  Or airports
                </span>
                <div className="flex-1 h-px bg-white/[0.07]" />
              </div>

              <div className="relative grid grid-cols-2 gap-2">
                {/* Side-by-Side From Input */}
                <div>
                  <input
                    type="text"
                    value={heroFrom}
                    onFocus={() => {
                      setShowHeroFromAc(true);
                      setShowHeroToAc(false);
                      setHeroAcIdx(-1);
                    }}
                    onBlur={() => window.setTimeout(() => setShowHeroFromAc(false), 140)}
                    onKeyDown={(e) => handleHeroAirportKeyDown('from', e)}
                    onChange={(e) => {
                      setHeroFrom(e.target.value);
                      setShowHeroFromAc(true);
                      setHeroAcIdx(-1);
                      setHeroError(null);
                    }}
                    placeholder="↗ From (JFK)"
                    aria-label="Departure airport or city"
                    autoComplete="off"
                    className="w-full min-h-[44px] px-3 rounded-xl bg-[#11141C] border border-white/[0.07] text-[16px] sm:text-[13.5px] text-white placeholder:text-white/40 focus:outline-none focus:border-[#38BDF8]/60"
                  />
                </div>

                {/* Side-by-Side To Input */}
                <div>
                  <input
                    type="text"
                    value={heroTo}
                    onFocus={() => {
                      setShowHeroToAc(true);
                      setShowHeroFromAc(false);
                      setHeroAcIdx(-1);
                    }}
                    onBlur={() => window.setTimeout(() => setShowHeroToAc(false), 140)}
                    onKeyDown={(e) => handleHeroAirportKeyDown('to', e)}
                    onChange={(e) => {
                      setHeroTo(e.target.value);
                      setShowHeroToAc(true);
                      setHeroAcIdx(-1);
                      setHeroError(null);
                    }}
                    placeholder="↘ To (SEA)"
                    aria-label="Destination airport or city"
                    autoComplete="off"
                    className="w-full min-h-[44px] px-3 rounded-xl bg-[#11141C] border border-white/[0.07] text-[16px] sm:text-[13.5px] text-white placeholder:text-white/40 focus:outline-none focus:border-[#38BDF8]/60"
                  />
                </div>

                {/* Full-Width Clean Global Airport Dropdown (Keyboard & Touch Accessible) */}
                {((showHeroFromAc && heroFromSuggestions.length > 0) ||
                  (showHeroToAc && heroToSuggestions.length > 0)) && (
                  <div
                    role="listbox"
                    className="absolute left-0 right-0 top-[calc(100%+6px)] z-50 max-h-[256px] overflow-y-auto sheet-scroll rounded-2xl bg-[#111319] border border-white/15 shadow-[0_18px_48px_rgba(0,0,0,0.94)] divide-y divide-white/[0.06] text-left"
                  >
                    {(showHeroFromAc ? heroFromSuggestions : heroToSuggestions).map((a, idx) => {
                      const cc = normalizeCountryCode(a.country);
                      const isActive = idx === heroAcIdx;
                      return (
                        <button
                          key={a.iata}
                          type="button"
                          role="option"
                          aria-selected={isActive}
                          onMouseDown={(e) => {
                            e.preventDefault();
                            if (showHeroFromAc) {
                              setHeroFrom(`${a.iata} · ${a.city}`);
                              setShowHeroFromAc(false);
                            } else {
                              setHeroTo(`${a.iata} · ${a.city}`);
                              setShowHeroToAc(false);
                            }
                            setHeroAcIdx(-1);
                            setHeroError(null);
                          }}
                          className={`w-full min-h-[44px] px-3.5 py-2.5 flex items-center justify-between gap-3 transition cursor-pointer ${
                            isActive ? 'bg-white/[0.14]' : 'hover:bg-white/[0.08]'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="text-[12.5px] font-bold text-white leading-tight whitespace-nowrap">
                              {a.city}{cc ? `, ${cc}` : ''}
                            </div>
                            <div className="text-[11px] text-white/50 leading-snug mt-0.5 whitespace-nowrap overflow-hidden">
                              {formatCompactAirportName(a.name)}
                            </div>
                          </div>
                          <span className="inline-flex items-center gap-1 font-mono-tabular text-[11.5px] font-bold text-[#38BDF8] shrink-0">
                            <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 text-white/60 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                              <path d="M12 2v3" />
                              <path d="M8 5h8" />
                              <path d="M6 8l1.5 4h9L18 8H6z" />
                              <path d="M9.5 12L8.5 21h7l-1-9" />
                              <path d="M7 21h10" />
                            </svg>
                            <span>{a.iata}</span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <button
                type="submit"
                className="w-full min-h-[44px] px-4 rounded-full bg-[#11141C] hover:bg-[#38BDF8]/[0.12] active:bg-[#38BDF8]/[0.18] active:scale-[0.98] border border-white/[0.12] hover:border-[#38BDF8] active:border-[#38BDF8] focus-visible:border-[#38BDF8] text-white hover:text-[#38BDF8] active:text-[#38BDF8] focus-visible:text-[#38BDF8] text-[13px] font-bold inline-flex items-center justify-center gap-1.5 transition cursor-pointer whitespace-nowrap"
              >
                <span>{heroFlightNo.trim() && (!heroFrom.trim() || !heroTo.trim()) ? `Look Up ${heroFlightNo.trim()}` : 'Check Side'}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>

              {heroError && (
                <p className="text-[11.5px] text-[#FBBF24] text-left px-2 pt-0.5">{heroError}</p>
              )}
            </form>
          </div>
        </div>

        {/* Precision Hero Showcase: Centerpiece iPhone Device Mockup + 4 Slowly-Appearing Floating Cards (Flanking on Desktop · 2x2 Below on Mobile) */}
        <div className="max-w-[420px] lg:max-w-[980px] mx-auto mt-10 sm:mt-12 grid grid-cols-2 lg:grid-cols-[264px_minmax(320px,350px)_264px] lg:grid-rows-2 gap-3 lg:gap-x-10 lg:gap-y-6 items-stretch lg:items-center justify-center">
          {/* Centerpiece iPhone Mockup — Sample Flight JFK -> SEA with Scroll-to-Sunset-Mountain-Logo Morph */}
          <div
            onClick={() => onSelectRoute('JFK', 'SEA')}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onSelectRoute('JFK', 'SEA');
              }
            }}
            className="col-span-2 lg:col-span-1 lg:col-start-2 lg:row-start-1 lg:row-span-2 mx-auto w-[316px] sm:w-[344px] rounded-[44px] bg-[#050608] border-[5px] border-[#1A1D24] shadow-[0_32px_90px_rgba(0,0,0,0.94),inset_0_1px_0_rgba(255,255,255,0.12)] overflow-hidden cursor-pointer group transition hover:scale-[1.01] text-left"
          >
            {/* Simulated 3D Map Header Inside Phone Screen */}
            <div className="relative h-[206px] bg-gradient-to-b from-[#081020] via-[#0B1528] to-[#06080E] px-4 pt-2.5 pb-3.5 flex flex-col justify-between overflow-hidden">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -top-8 -right-8 w-40 h-40 rounded-full bg-[#38BDF8]/14 blur-2xl"
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute bottom-0 -left-8 w-36 h-36 rounded-full bg-[#34D399]/10 blur-2xl"
              />

              {/* Subtle iPhone Dynamic Island Pill */}
              <div className="relative z-10 flex justify-center">
                <span
                  aria-hidden="true"
                  className="w-[76px] h-[19px] rounded-full bg-black border border-white/[0.06] shadow-inner"
                />
              </div>

              {/* Telemetry HUD Row */}
              <div className="relative z-10 flex items-center justify-between text-[10px] font-mono-tabular text-white/80 mt-1">
                <span className="px-2.5 py-1 rounded-full bg-black/80 border border-white/[0.11] font-bold">
                  294° NW · 👁 CHASE · 36K ft
                </span>
                <span className="px-2 py-0.5 rounded-full bg-[#34D399]/18 border border-[#34D399]/30 text-[#34D399] font-bold">
                  3D
                </span>
              </div>

              {/* Glowing Emerald-to-Sky Route Arc + Beacon Node + POI Dots Inside Phone */}
              <svg viewBox="0 0 300 88" className="relative z-10 w-full h-[78px] my-auto overflow-visible" aria-hidden="true">
                <defs>
                  <linearGradient id="lpPhoneArc" x1="0%" y1="0%" x2="100%" y2="0%">
                    <stop offset="0%" stopColor="#34D399" />
                    <stop offset="52%" stopColor="#38BDF8" />
                    <stop offset="100%" stopColor="#FBBF24" />
                  </linearGradient>
                  <radialGradient id="lpPhoneBeacon" cx="50%" cy="50%" r="50%">
                    <stop offset="0%" stopColor="#FFFFFF" stopOpacity="1" />
                    <stop offset="35%" stopColor="#34D399" stopOpacity="0.9" />
                    <stop offset="100%" stopColor="#34D399" stopOpacity="0" />
                  </radialGradient>
                </defs>
                <path
                  d="M 22 68 Q 150 6 278 64"
                  fill="none"
                  stroke="#38BDF8"
                  strokeWidth="9"
                  strokeLinecap="round"
                  opacity="0.18"
                />
                <path
                  d="M 22 68 Q 150 6 278 64"
                  fill="none"
                  stroke="url(#lpPhoneArc)"
                  strokeWidth="3.2"
                  strokeDasharray="4 6"
                  strokeLinecap="round"
                  opacity="0.95"
                />
                <circle cx="22" cy="68" r="4" fill="#FFFFFF" />
                <circle cx="96" cy="40" r="4.5" fill="#FF9F0A" stroke="#06080E" strokeWidth="1.5" />
                <circle cx="192" cy="36" r="14" fill="url(#lpPhoneBeacon)" />
                <circle cx="192" cy="36" r="5" fill="#FFFFFF" />
                <circle cx="278" cy="64" r="4" fill="#FFFFFF" />
              </svg>

              {/* Origin / Tap Prompt / Destination Row */}
              <div className="relative z-10 flex items-center justify-between text-[10px]">
                <span className="px-2 py-0.5 rounded-full bg-white text-black font-bold font-mono-tabular">JFK</span>
                <span className="text-[10.5px] font-medium text-white/75">Tap to fly JFK → SEA in 3D</span>
                <span className="px-2 py-0.5 rounded-full bg-white text-black font-bold font-mono-tabular">SEA</span>
              </div>
            </div>

            {/* Simulated iOS Bottom Sheet Inside Phone */}
            <div className="px-4 pt-2.5 pb-3.5 bg-[#0B0D13] border-t border-white/[0.08] space-y-3">
              {/* Subtle iOS Sheet Grabber */}
              <div aria-hidden="true" className="w-9 h-1 rounded-full bg-white/[0.18] mx-auto" />

              <div className="flex items-center justify-between">
                <div>
                  <div className="text-[15.5px] font-bold text-white leading-tight">JFK → SEA</div>
                  <div className="text-[11px] text-[#7D8594]">New York to Seattle · 5h 48m</div>
                </div>
                <div className="flex items-center gap-3 text-right">
                  <div>
                    <div className="text-[15px] font-bold text-[#34D399] leading-none">R</div>
                    <div className="text-[10px] text-[#7D8594] mt-0.5">Best</div>
                  </div>
                  <div>
                    <div className="text-[15px] font-bold text-white leading-none">10</div>
                    <div className="text-[10px] text-[#7D8594] mt-0.5">Sights</div>
                  </div>
                </div>
              </div>

              {/* Scroll-Driven Morph Stage: Left vs. Right Stat Cards Morph Into Yellow Mountain Sunset Window Logo */}
              {(() => {
                const cardsOpacity = Math.max(0, 1 - scrollMorphT / 0.36);
                const cardsShift = Math.min(1, scrollMorphT / 0.4) * 24;
                const logoOpacity = Math.min(1, Math.max(0, (scrollMorphT - 0.34) / 0.24));
                const frameDraw = Math.min(1, Math.max(0, (scrollMorphT - 0.36) / 0.34));
                const peakDraw = Math.min(1, Math.max(0, (scrollMorphT - 0.56) / 0.36));
                const sunsetOpacity = Math.min(1, Math.max(0, (scrollMorphT - 0.52) / 0.38));
                return (
                  <div className="relative min-h-[86px]">
                    {/* Layer A: Left vs Right Clean Stat Cards */}
                    <div
                      style={{ opacity: cardsOpacity }}
                      className="grid grid-cols-2 gap-2 transition-opacity duration-75"
                    >
                      <div
                        style={{ transform: `translate3d(${cardsShift.toFixed(1)}px, 0, 0) scale(${(1 - scrollMorphT * 0.06).toFixed(3)})` }}
                        className="rounded-2xl bg-[#11141C] border border-white/[0.07] p-2.5 text-left"
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] font-bold text-white">← Left</span>
                          <span className="px-1.5 py-0.5 rounded-full bg-[#FBBF24] text-black text-[10px] font-bold font-mono-tabular">
                            8.4
                          </span>
                        </div>
                        <div className="text-[10px] text-[#848B9A] mt-1 leading-snug">
                          Mount Rainier, Cascades &amp; Puget Sound
                        </div>
                      </div>

                      <div
                        style={{ transform: `translate3d(${(-cardsShift).toFixed(1)}px, 0, 0) scale(${(1 - scrollMorphT * 0.06).toFixed(3)})` }}
                        className="rounded-2xl bg-[#11141C] border border-[#34D399]/35 p-2.5 text-left"
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] font-bold text-white">Right →</span>
                          <span className="px-1.5 py-0.5 rounded-full bg-[#34D399] text-black text-[10px] font-bold font-mono-tabular">
                            9.4
                          </span>
                        </div>
                        <div className="text-[10px] text-[#848B9A] mt-1 leading-snug">
                          Manhattan Skyline, Great Lakes &amp; shaded cruise
                        </div>
                      </div>
                    </div>

                    {/* Layer B: Window Seat Logo — Airplane Window + Golden Sunset Glow + Drawing Yellow Mountain Peak */}
                    <div
                      aria-hidden={logoOpacity < 0.05}
                      style={{
                        opacity: logoOpacity,
                        transform: `scale(${(0.86 + 0.14 * logoOpacity).toFixed(3)})`,
                      }}
                      className="pointer-events-none absolute inset-0 rounded-2xl bg-black border border-white/[0.1] flex items-center justify-center gap-3.5 px-4 overflow-hidden"
                    >
                      <div
                        style={{ opacity: sunsetOpacity * 0.55 }}
                        className="absolute inset-0 bg-[radial-gradient(circle_at_34%_58%,rgba(250,204,21,0.34),rgba(251,146,60,0.16)_42%,transparent_72%)]"
                      />
                      <svg viewBox="0 0 512 512" fill="none" className="w-16 h-16 shrink-0 relative z-10" aria-hidden="true">
                        <defs>
                          <clipPath id="lpSunsetWindowClip">
                            <rect x="148" y="88" width="216" height="336" rx="108" />
                          </clipPath>
                          <radialGradient id="lpSunsetSky" cx="50%" cy="62%" r="58%">
                            <stop offset="0%" stopColor="#FACC15" stopOpacity="0.92" />
                            <stop offset="42%" stopColor="#FB923C" stopOpacity="0.58" />
                            <stop offset="78%" stopColor="#7C2D12" stopOpacity="0.28" />
                            <stop offset="100%" stopColor="#000000" stopOpacity="0" />
                          </radialGradient>
                        </defs>
                        <rect width="512" height="512" rx="112" fill="#000000" />
                        <g clipPath="url(#lpSunsetWindowClip)">
                          <rect
                            x="148"
                            y="88"
                            width="216"
                            height="336"
                            fill="url(#lpSunsetSky)"
                            opacity={sunsetOpacity}
                          />
                          <circle
                            cx="256"
                            cy={262 - sunsetOpacity * 16}
                            r="36"
                            fill="#FDE047"
                            opacity={sunsetOpacity * 0.88}
                          />
                          <polyline
                            points="132,324 256,244 380,324"
                            fill="none"
                            stroke="#FACC15"
                            strokeWidth="26"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            strokeDasharray="320"
                            strokeDashoffset={(1 - peakDraw) * 320}
                          />
                          {peakDraw >= 0.92 && (
                            <g>
                              <circle
                                cx="256"
                                cy="244"
                                r="56"
                                fill="#FACC15"
                                className="ws-sun-burst"
                              />
                              <circle
                                cx="256"
                                cy="244"
                                r="26"
                                fill="none"
                                stroke="#FDE047"
                                strokeWidth="6"
                                className="ws-peak-ring"
                              />
                              <g className="ws-peak-pop">
                                <circle cx="256" cy="244" r="30" fill="#FACC15" opacity="0.42" />
                                <circle cx="256" cy="244" r="16" fill="#FEF08A" opacity="0.98" />
                                <circle cx="256" cy="244" r="7.5" fill="#FFFFFF" opacity="0.96" />
                              </g>
                            </g>
                          )}
                        </g>
                        <rect
                          x="148"
                          y="88"
                          width="216"
                          height="336"
                          rx="108"
                          stroke="#38BDF8"
                          strokeWidth="28"
                          strokeDasharray="960"
                          strokeDashoffset={(1 - frameDraw) * 960}
                        />
                      </svg>
                      <div className="relative z-10 text-left min-w-0">
                        <div className="text-[12.5px] font-bold text-white tracking-tight">
                          Window Seat
                        </div>
                        <div className="text-[10.5px] text-[#FDE047] font-semibold mt-0.5">
                          Golden Hour &amp; Peaks Timed
                        </div>
                        <div className="text-[10px] text-white/55 mt-0.5">
                          Left vs. Right unified in 3D
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* Full-Width Pure White Pill CTA Inside Phone */}
              <div className="w-full py-2.5 rounded-full bg-white group-hover:bg-white/92 text-black text-[12.5px] font-bold inline-flex items-center justify-center gap-1.5 transition shadow-[0_8px_22px_rgba(255,255,255,0.08)]">
                <span>Launch 3D Flight Preview</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </div>

              {/* Subtle iPhone Home Indicator Bar */}
              <div aria-hidden="true" className="w-28 h-1 rounded-full bg-white/[0.22] mx-auto pt-0.5" />
            </div>
          </div>

          {/* Flanking Floating Card 1 (Top-Left on Desktop · Row 2 Col 1 on Mobile) */}
          <div className="lg:col-start-1 lg:row-start-1 lg:self-end lg:mb-3 lg:-translate-x-2">
            <div className="ws-float-a h-full rounded-2xl bg-[#0B0D13] border border-white/[0.09] shadow-[0_14px_34px_rgba(0,0,0,0.68)] p-4 text-left select-none">
              <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-[#34D399]">
                <Eye className="w-3.5 h-3.5 shrink-0" />
                <span>Left vs. Right</span>
              </div>
              <div className="text-[14px] sm:text-[15px] font-bold text-white mt-1.5 leading-snug">
                Best Side in 1 Tap
              </div>
              <p className="text-[11.5px] sm:text-[12px] text-[#7D8594] mt-1 leading-relaxed">
                Ranked by landmarks, sun glare &amp; approach.
              </p>
            </div>
          </div>

          {/* Flanking Floating Card 2 (Bottom-Left on Desktop · Row 2 Col 2 on Mobile) */}
          <div className="lg:col-start-1 lg:row-start-2 lg:self-start lg:mt-3 lg:translate-x-3">
            <div className="ws-float-b h-full rounded-2xl bg-[#0B0D13] border border-white/[0.09] shadow-[0_14px_34px_rgba(0,0,0,0.68)] p-4 text-left select-none">
              <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-[#FBBF24]">
                <Sun className="w-3.5 h-3.5 shrink-0" />
                <span>Shade &amp; Sleep</span>
              </div>
              <div className="text-[14px] sm:text-[15px] font-bold text-white mt-1.5 leading-snug">
                92% Shaded Cabin
              </div>
              <p className="text-[11.5px] sm:text-[12px] text-[#7D8594] mt-1 leading-relaxed">
                Avoid direct glare &amp; catch golden hour.
              </p>
            </div>
          </div>

          {/* Flanking Floating Card 3 (Top-Right on Desktop · Row 3 Col 1 on Mobile) */}
          <div className="lg:col-start-3 lg:row-start-1 lg:self-end lg:mb-3 lg:translate-x-2">
            <div className="ws-float-c h-full rounded-2xl bg-[#0B0D13] border border-white/[0.09] shadow-[0_14px_34px_rgba(0,0,0,0.68)] p-4 text-left select-none">
              <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-[#38BDF8]">
                <Plane className="w-3.5 h-3.5 shrink-0" />
                <span>Live 3D View</span>
              </div>
              <div className="text-[14px] sm:text-[15px] font-bold text-white mt-1.5 leading-snug">
                Window + Terrain
              </div>
              <p className="text-[11.5px] sm:text-[12px] text-[#7D8594] mt-1 leading-relaxed">
                Empire State, Rainier &amp; peaks in real 3D.
              </p>
            </div>
          </div>

          {/* Flanking Floating Card 4 (Bottom-Right on Desktop · Row 3 Col 2 on Mobile) */}
          <div className="lg:col-start-3 lg:row-start-2 lg:self-start lg:mt-3 lg:-translate-x-3">
            <div className="ws-float-d h-full rounded-2xl bg-[#0B0D13] border border-white/[0.09] shadow-[0_14px_34px_rgba(0,0,0,0.68)] p-4 text-left select-none">
              <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-[#34D399]">
                <WifiOff className="w-3.5 h-3.5 shrink-0" />
                <span>Airplane Mode</span>
              </div>
              <div className="text-[14px] sm:text-[15px] font-bold text-white mt-1.5 leading-snug">
                Works at 35,000 ft
              </div>
              <p className="text-[11.5px] sm:text-[12px] text-[#7D8594] mt-1 leading-relaxed">
                Offline routes, GPS lock &amp; zero cabin Wi-Fi.
              </p>
            </div>
          </div>
        </div>

        {/* Mini Horizontal Live 3D Map Preview (JFK -> SEA: Hold to Orbit Around Empire State Spire / Rainier Peak, Tap to Snap!) */}
        <HeroMini3DPreview
          onLaunchLandmark={(landmarkId) => onSelectRoute('JFK', 'SEA', landmarkId)}
        />
      </section>

      {/* Install Window Seat PWA + Flighty-Style Fast Import & Share Strip (Right Under Glacier 3D Module) */}
      <section id="download" className="py-14 px-4 sm:px-6 border-t border-white/[0.08]">
        <div className="max-w-5xl mx-auto space-y-4">
          <div className="rounded-[28px] bg-[#0B0D13] border border-white/[0.08] p-6 sm:p-8 space-y-5">
            <div className="space-y-1.5">
              <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.14em] text-[#38BDF8]">
                <Smartphone className="w-3.5 h-3.5" />
                <span>Progressive Web App</span>
              </div>
              <h2 className="font-display text-[24px] sm:text-[28px] font-bold text-white tracking-tight">
                Install Window Seat
              </h2>
              <p className="text-[13px] text-[#9CA3AF] leading-relaxed max-w-2xl">
                Add Window Seat to your Home Screen or Dock for instant full-screen launch and automatic Airplane-Mode maps at 35,000 ft, with no App Store download needed.
              </p>
            </div>

            {isInstalled ? (
              <div className="rounded-2xl bg-[#34D399]/10 border border-[#34D399]/30 px-4 py-3 text-[12.5px] font-semibold text-[#34D399] inline-flex items-center gap-2">
                <Check className="w-4 h-4 shrink-0" />
                <span>Window Seat is installed on this device</span>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <button
                  type="button"
                  onClick={() => setInstallGuide('ios')}
                  className="rounded-2xl bg-[#111318] hover:bg-[#191C24] border border-white/[0.1] hover:border-white/[0.24] px-4 py-3 flex items-center justify-center gap-2 text-[12.5px] font-semibold text-white transition cursor-pointer"
                >
                  <AppleLogo className="w-4 h-4 shrink-0" />
                  <span>Install on iOS</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    if (isInstallable) {
                      install();
                    } else {
                      setInstallGuide('android');
                    }
                  }}
                  className="rounded-2xl bg-[#111318] hover:bg-[#191C24] border border-white/[0.1] hover:border-white/[0.24] px-4 py-3 flex items-center justify-center gap-2 text-[12.5px] font-semibold text-white transition cursor-pointer"
                >
                  <AndroidLogo className="w-4 h-4 shrink-0 text-[#34D399]" />
                  <span>Install on Android</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    if (isInstallable) {
                      install();
                    } else {
                      setInstallGuide('desktop');
                    }
                  }}
                  className="rounded-2xl bg-[#111318] hover:bg-[#191C24] border border-white/[0.1] hover:border-white/[0.24] px-4 py-3 flex items-center justify-center gap-2 text-[12.5px] font-semibold text-white transition cursor-pointer"
                >
                  <Monitor className="w-4 h-4 shrink-0 text-[#38BDF8]" />
                  <span>Install on Desktop</span>
                </button>
              </div>
            )}
          </div>

          {/* 3 Equal Precision Value Props */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="rounded-[24px] bg-[#0B0D13] border border-white/[0.08] p-5 sm:p-6 space-y-2.5">
              <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-[#38BDF8]">
                <Mail className="w-3.5 h-3.5 shrink-0" />
                <span>Instant Sync</span>
              </div>
              <h3 className="font-display text-[16px] font-bold text-white tracking-tight">
                Import flights in seconds
              </h3>
              <p className="text-[12.5px] text-[#7D8594] leading-relaxed">
                Pull upcoming trips from Gmail, scan a boarding pass screenshot, or drop in a Flighty CSV or Calendar (.ics) file.
              </p>
            </div>

            <div className="rounded-[24px] bg-[#0B0D13] border border-white/[0.08] p-5 sm:p-6 space-y-2.5">
              <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-[#34D399]">
                <Share2 className="w-3.5 h-3.5 shrink-0" />
                <span>1-Tap Card</span>
              </div>
              <h3 className="font-display text-[16px] font-bold text-white tracking-tight">
                Share your flight path
              </h3>
              <p className="text-[12.5px] text-[#7D8594] leading-relaxed">
                Send one link or 3D landmark card to friends so they can preview your route, best window side, and timed sights.
              </p>
            </div>

            <div className="rounded-[24px] bg-[#0B0D13] border border-white/[0.08] p-5 sm:p-6 space-y-2.5">
              <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-[#FBBF24]">
                <Globe className="w-3.5 h-3.5 shrink-0" />
                <span>Deep Context</span>
              </div>
              <h3 className="font-display text-[16px] font-bold text-white tracking-tight">
                Jump to Google Earth and Search
              </h3>
              <p className="text-[12.5px] text-[#7D8594] leading-relaxed">
                Tap the globe icon on any landmark to fly into 3D Google Earth, or tap the link icon for instant Google Search context.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Featured Scenic Routes Grid (Norway · Matterhorn · Dolomites · Patagonia · Hawaiʻi · New Zealand) */}
      <section id="routes" className="py-16 px-4 sm:px-6 border-t border-white/[0.08]">
        <div className="max-w-5xl mx-auto space-y-8">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
            <div>
              <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#38BDF8]">
                Iconic Corridors
              </div>
              <h2 className="font-display text-[26px] sm:text-[32px] font-bold text-white tracking-tight mt-1">
                Explore Scenic 3D Routes
              </h2>
            </div>
            <button
              type="button"
              onClick={onExploreMap}
              className="text-[13px] font-semibold text-[#38BDF8] hover:text-white transition inline-flex items-center gap-1 cursor-pointer self-start sm:self-auto"
            >
              <span>Search any route on Earth</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {FEATURED_ROUTES.map((r) => (
              <button
                key={`${r.origin}-${r.dest}`}
                type="button"
                onClick={() => onSelectRoute(r.origin, r.dest)}
                className="text-left rounded-2xl bg-[#0B0D13] hover:bg-[#11141C] border border-white/[0.08] hover:border-white/[0.2] p-4 space-y-3 transition active:scale-[0.99] cursor-pointer group"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-[15px] font-bold text-white group-hover:text-[#38BDF8] transition">
                      {r.title}
                    </div>
                    <div className="text-[11.5px] text-[#9CA3AF]">{r.region}</div>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10.5px] font-bold whitespace-nowrap ${
                      r.bestSide === 'LEFT'
                        ? 'bg-[#38BDF8]/18 text-[#38BDF8]'
                        : 'bg-[#FF9F0A]/18 text-[#FF9F0A]'
                    }`}
                  >
                    {r.bestSide === 'LEFT' ? '← Left' : 'Right →'}
                  </span>
                </div>
                <p className="text-[12px] text-[#9CA3AF] leading-snug whitespace-nowrap">{r.highlight}</p>
                <div className="flex items-center justify-between pt-1 text-[11px] font-mono-tabular">
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`px-2 py-0.5 rounded-full font-semibold ${
                        r.bestSide === 'LEFT'
                          ? 'bg-[#34D399]/16 border border-[#34D399]/35 text-[#34D399] font-bold'
                          : 'bg-[#16181E] text-white/75'
                      }`}
                    >
                      L {r.leftScore}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full font-semibold ${
                        r.bestSide === 'RIGHT'
                          ? 'bg-[#34D399]/16 border border-[#34D399]/35 text-[#34D399] font-bold'
                          : 'bg-[#16181E] text-white/75'
                      }`}
                    >
                      R {r.rightScore}
                    </span>
                  </div>
                  <span className="text-[#38BDF8] font-semibold">Preview 3D →</span>
                </div>
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* Explore by Iconic Landmark Visual Strip (WhichSideOfThePlane-Inspired + Santa's North Pole -> Chicago!) */}
      <section id="landmarks" className="py-16 px-4 sm:px-6 border-t border-white/[0.08]">
        <div className="max-w-5xl mx-auto space-y-6">
          <div>
            <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#38BDF8]">
              Landmarks From The Air
            </div>
            <h2 className="font-display text-[26px] sm:text-[32px] font-bold text-white tracking-tight mt-1">
              Pick a Wonder to See
            </h2>
            <p className="text-[13.5px] text-[#9CA3AF] mt-1">
              Tap any landmark below to launch its signature corridor right on the 3D globe.
            </p>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3.5">
            {ICONIC_LANDMARKS.map((lm, idx) => (
              <button
                key={lm.name}
                type="button"
                onClick={() => onSelectRoute(lm.origin, lm.dest)}
                className={`group relative h-[198px] sm:h-[214px] text-left rounded-2xl overflow-hidden border transition active:scale-[0.98] cursor-pointer flex flex-col justify-between p-3.5 ${
                  lm.isSanta
                    ? 'border-[#34D399]/45 bg-[#04101B] hover:border-[#34D399]'
                    : 'border-white/[0.12] bg-[#080C12] hover:border-white/[0.3]'
                }`}
              >
                {/* Full-Bleed Edge-to-Edge 3D-Tilted Geospatial Satellite Imagery (Zero Black Bars!) */}
                <img
                  src={aerialTileUrl(lm.lat, lm.lon, lm.zoom)}
                  alt={`${lm.name} aerial view`}
                  loading="lazy"
                  decoding="async"
                  style={{
                    transform: `perspective(720px) rotateX(9deg) rotateZ(${idx % 2 === 0 ? '-2.2deg' : '2.2deg'}) scale(1.22)`,
                  }}
                  className="pointer-events-none absolute inset-0 w-full h-full object-cover transition-transform duration-700 ease-out group-hover:scale-[1.3] group-hover:rotate-0 opacity-95"
                />
                {lm.isSanta && (
                  <>
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 bg-gradient-to-br from-[#064E3B]/45 via-[#0F172A]/25 to-[#020617]/75"
                    />
                    <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden z-[5]">
                      {Array.from({ length: 18 }, (_, sIdx) => (
                        <span
                          key={sIdx}
                          className="ws-snowflake-card"
                          style={{
                            left: `${(sIdx * 43 + 5) % 100}%`,
                            width: `${2.5 + (sIdx % 3) * 1.2}px`,
                            height: `${2.5 + (sIdx % 3) * 1.2}px`,
                            ['--snow-dur' as string]: `${4.8 + (sIdx % 5) * 1.1}s`,
                            ['--snow-delay' as string]: `${-((sIdx * 1.1) % 6)}s`,
                            ['--snow-dx' as string]: `${(sIdx % 2 === 0 ? 1 : -1) * (8 + (sIdx % 14))}px`,
                            ['--snow-o' as string]: `${0.68 + (sIdx % 3) * 0.1}`,
                          }}
                        />
                      ))}
                    </div>
                  </>
                )}
                <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/92 via-black/38 to-black/18" />

                {/* Top Side Pill */}
                <div className="relative z-10 flex justify-end">
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold backdrop-blur-md ${
                      lm.side === 'Left'
                        ? 'bg-[#08121E]/75 text-[#7DD3FC] border border-[#38BDF8]/45'
                        : lm.side === 'Right'
                        ? 'bg-[#1C1206]/75 text-[#FDE68A] border border-[#FF9F0A]/45'
                        : 'bg-[#061A14]/75 text-[#A7F3D0] border border-[#34D399]/45'
                    }`}
                  >
                    {lm.side === 'Left' ? '← Left' : lm.side === 'Right' ? 'Right →' : '↔ Both'}
                  </span>
                </div>

                {/* Bottom Overlay Title & Corridor */}
                <div className="relative z-10 space-y-0.5">
                  <div className="text-[13.5px] sm:text-[14px] font-bold text-white group-hover:text-[#38BDF8] transition leading-tight drop-shadow-[0_2px_8px_rgba(0,0,0,0.85)]">
                    {lm.name}
                  </div>
                  <div className="text-[11px] text-white/80 leading-snug drop-shadow-[0_1px_6px_rgba(0,0,0,0.9)]">
                    {lm.subtitle}
                  </div>
                  <div className="text-[10.5px] font-mono-tabular font-bold text-[#7DD3FC] pt-1 drop-shadow-[0_1px_6px_rgba(0,0,0,0.9)]">
                    {lm.routeLabel}
                  </div>
                </div>
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* Honest Side-by-Side Comparison Section (Credit to Flighty App + Seat Sites) */}
      <section id="compare" className="py-16 px-4 sm:px-6 border-t border-white/[0.08]">
        <div className="max-w-3xl mx-auto space-y-6">
          <div className="text-center space-y-2">
            <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#38BDF8]">
              Honest Comparison
            </div>
            <h2 className="font-display text-[26px] sm:text-[32px] font-bold text-white tracking-tight">
              Compare Window Seat
            </h2>
            <p className="text-[13.5px] text-[#9CA3AF]">
              Flighty App owns live flight tracking and delay alerts. Window Seat owns everything outside your window.
            </p>
          </div>

          {/* Core Value Prop Pills Directly Above Comparison Table */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-center">
            <div className="rounded-2xl bg-[#0B0D13] border border-white/[0.08] px-3.5 py-2.5 flex items-center justify-center gap-2 text-[12px] font-medium text-[#D1D5DB]">
              <Lock className="w-3.5 h-3.5 text-[#34D399] shrink-0" />
              <span>Private · Zero accounts</span>
            </div>
            <div className="rounded-2xl bg-[#0B0D13] border border-white/[0.08] px-3.5 py-2.5 flex items-center justify-center gap-2 text-[12px] font-medium text-[#D1D5DB]">
              <Sparkles className="w-3.5 h-3.5 text-[#38BDF8] shrink-0" />
              <span>100% Free · Open data</span>
            </div>
            <div className="rounded-2xl bg-[#0B0D13] border border-white/[0.08] px-3.5 py-2.5 flex items-center justify-center gap-2 text-[12px] font-medium text-[#D1D5DB]">
              <WifiOff className="w-3.5 h-3.5 text-[#FBBF24] shrink-0" />
              <span>Works in Airplane Mode</span>
            </div>
          </div>

          <div className="rounded-2xl bg-[#0B0D13] border border-white/[0.08] overflow-hidden">
            <div className="grid grid-cols-[minmax(0,2.2fr)_repeat(3,minmax(0,0.65fr))] items-center gap-1 px-3 sm:px-4 py-3 bg-[#111317] border-b border-white/[0.08] text-center">
              <div className="text-left text-[10px] font-bold uppercase tracking-[0.08em] text-white/45">
                Feature
              </div>
              <div className="text-[9.5px] sm:text-[10.5px] font-bold uppercase tracking-wide text-[#34D399] leading-tight">
                Window Seat
              </div>
              <div className="text-[9.5px] sm:text-[10.5px] font-semibold uppercase tracking-wide text-[#9CA3AF] leading-tight">
                Flighty App
              </div>
              <div className="text-[9.5px] sm:text-[10.5px] font-semibold uppercase tracking-wide text-[#9CA3AF] leading-tight">
                Seat Sites
              </div>
            </div>
            <div className="divide-y divide-white/[0.06]">
              {COMPARE_ROWS.map((row) => (
                <div
                  key={row.label}
                  className="grid grid-cols-[minmax(0,2.2fr)_repeat(3,minmax(0,0.65fr))] items-center gap-1 px-3 sm:px-4 py-2.5 text-center"
                >
                  <div className="text-left text-[11.5px] sm:text-[13px] font-medium text-[#F5F7FA] leading-snug pr-2">
                    {row.label}
                  </div>
                  <div className="flex justify-center">{renderCell(row.windowSeat, true)}</div>
                  <div className="flex justify-center">{renderCell(row.flighty)}</div>
                  <div className="flex justify-center">{renderCell(row.seatSites)}</div>
                </div>
              ))}
            </div>
          </div>

          <p className="text-[12px] text-[#9CA3AF] text-center leading-relaxed max-w-2xl mx-auto">
            The makers love and use Flighty App for FAA delay predictions, gate changes, and inbound aircraft tracking. Window Seat is built to pair right alongside it, answering which side of the plane to sit on and 3D previews of what to see on the route.
          </p>
        </div>
      </section>

      {/* Agents Section */}
      <section id="agents" className="py-16 px-4 sm:px-6 border-t border-white/[0.08]">
        <div className="max-w-3xl mx-auto rounded-[28px] bg-[#0B0D13] border border-white/[0.08] p-6 sm:p-8 space-y-5">
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-1.5">
              <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.14em] text-[#38BDF8]">
                <Bot className="w-3.5 h-3.5" />
                <span>Window Seat for Agents</span>
              </div>
              <h2 className="font-display text-[24px] sm:text-[28px] font-bold text-white tracking-tight">
                Guidance with AI Agents
              </h2>
              <p className="text-[13px] text-[#9CA3AF] leading-relaxed">
                Copy one prompt so your preferred Agent automatically checks Window Seat before you book or board.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
            {AGENT_LINKS.map((ag) => (
              <a
                key={ag.name}
                href={ag.url}
                target="_blank"
                rel="noopener noreferrer"
                onClick={handleCopyPrompt}
                className="rounded-2xl bg-[#0A0B0E] hover:bg-[#14161D] border border-white/[0.09] hover:border-white/[0.22] px-3.5 py-2.5 flex items-center justify-center gap-2 text-[12.5px] font-medium text-[#E5E7EB] transition"
              >
                {ag.renderIcon()}
                <span>{ag.name}</span>
                <ExternalLink className="w-3 h-3 text-white/40" />
              </a>
            ))}
          </div>

          <button
            type="button"
            onClick={handleCopyPrompt}
            className="w-full rounded-2xl bg-[#38BDF8] hover:bg-[#38BDF8]/90 border border-[#38BDF8] px-4 py-2.5 flex items-center justify-center gap-2 text-[12.5px] font-bold text-black transition cursor-pointer"
          >
            {copiedPrompt ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
            <span>{copiedPrompt ? 'Copied Prompt' : 'Copy Prompt'}</span>
          </button>
        </div>
      </section>

      {/* Compact 4-Question FAQ */}
      <section id="faq" className="py-14 px-4 sm:px-6 border-t border-white/[0.08]">
        <div className="max-w-3xl mx-auto space-y-6">
          <div className="text-center">
            <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#38BDF8]">
              Quick Answers
            </div>
            <h2 className="font-display text-[22px] sm:text-[26px] font-bold text-white tracking-tight mt-1">
              Frequently Asked Questions
            </h2>
          </div>

          <div className="rounded-2xl bg-[#0B0D13] border border-white/[0.08] divide-y divide-white/[0.06] overflow-hidden">
            {FAQ_ITEMS.map((item, idx) => {
              const isOpen = openFaqIdx === idx;
              return (
                <div key={item.q}>
                  <button
                    type="button"
                    onClick={() => setOpenFaqIdx(isOpen ? null : idx)}
                    className="w-full px-4 sm:px-5 py-4 flex items-center justify-between gap-2 text-left hover:bg-white/[0.03] transition cursor-pointer"
                  >
                    <span className="text-[12.5px] sm:text-[13.5px] font-semibold text-white whitespace-nowrap">
                      {item.q}
                    </span>
                    <ChevronDown
                      className={`w-4 h-4 text-[#9CA3AF] shrink-0 transition-transform duration-200 ${
                        isOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </button>
                  {isOpen && (
                    <div className="px-4 sm:px-5 pb-4 text-[12.5px] text-[#9CA3AF] leading-relaxed">
                      {item.a}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Clean Footer */}
      <footer className="pt-10 pb-12 px-4 sm:px-6 border-t border-white/[0.08] text-center space-y-8">
        <div className="max-w-5xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-4 text-[12px] text-white/45">
          <div className="flex items-center gap-2">
            <WindowSeatLogo className="w-4 h-4" />
            <span>Window Seat · 3D Scenic Flight Path Guide</span>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-4">
            <button type="button" onClick={onExploreMap} className="text-[#9CA3AF] hover:text-white transition cursor-pointer">
              Explore Map
            </button>
            <button type="button" onClick={() => scrollToSection('agents')} className="text-[#9CA3AF] hover:text-white transition cursor-pointer">
              For Agents
            </button>
            <button type="button" onClick={() => scrollToSection('download')} className="text-[#9CA3AF] hover:text-white transition cursor-pointer">
              Download
            </button>
          </div>
        </div>

        {/* Explore More · Leave No Trace Outdoor Stewardship Sign-Off */}
        <div id="explore-more" className="max-w-md mx-auto pt-6 border-t border-white/[0.06] flex flex-col items-center gap-2">
          <div className="w-9 h-9 rounded-full bg-[#34D399]/[0.08] border border-[#34D399]/30 flex items-center justify-center text-[#34D399]">
            <TreePine className="w-4 h-4" strokeWidth={1.8} />
          </div>
          <div className="font-display text-[13.5px] font-bold text-white tracking-tight">
            Explore More
          </div>
          <p className="text-[12px] text-[#9CA3AF] leading-relaxed">
            We hope this inspires you to get outside,
            <br />
            and always remember to{' '}
            <a
              href="https://lnt.org/why/7-principles/"
              target="_blank"
              rel="noopener noreferrer"
              className="text-white hover:text-white/80 font-semibold underline underline-offset-2 transition"
            >
              Leave No Trace
            </a>
            !
          </p>
        </div>
      </footer>

      {/* Clean Install Guide Modal (iOS / Android / Desktop) */}
      {installGuide && (
        <div
          onClick={() => setInstallGuide(null)}
          className="fixed inset-0 z-[120] flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-3xl bg-[#111318] border border-white/[0.14] p-6 shadow-2xl space-y-4 text-left"
          >
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-[15px] font-bold text-white flex items-center gap-2">
                {installGuide === 'ios' ? (
                  <>
                    <AppleLogo className="w-4 h-4" />
                    <span>Install on iPhone / iPad</span>
                  </>
                ) : installGuide === 'android' ? (
                  <>
                    <AndroidLogo className="w-4 h-4 text-[#34D399]" />
                    <span>Install on Android</span>
                  </>
                ) : (
                  <>
                    <Monitor className="w-4 h-4 text-[#38BDF8]" />
                    <span>Install on Desktop</span>
                  </>
                )}
              </h3>
              <button
                type="button"
                onClick={() => setInstallGuide(null)}
                aria-label="Close install guide"
                className="w-9 h-9 rounded-full bg-white/[0.08] hover:bg-white/[0.16] flex items-center justify-center text-white transition cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {installGuide === 'ios' ? (
              <ol className="text-[13px] text-[#D1D5DB] leading-relaxed space-y-2 list-decimal list-inside">
                <li>
                  Open Window Seat in <strong>Safari</strong> and tap the <strong>Share</strong> button.
                </li>
                <li>
                  Scroll down and tap <strong>Add to Home Screen</strong>.
                </li>
                <li>
                  Tap <strong>Add</strong> for full-screen offline access at 35,000 ft.
                </li>
              </ol>
            ) : installGuide === 'android' ? (
              <ol className="text-[13px] text-[#D1D5DB] leading-relaxed space-y-2 list-decimal list-inside">
                <li>
                  Open Window Seat in <strong>Chrome</strong> and tap the <strong>⋮ Menu</strong>.
                </li>
                <li>
                  Tap <strong>Add to Home screen</strong> or <strong>Install app</strong>.
                </li>
              </ol>
            ) : (
              <ol className="text-[13px] text-[#D1D5DB] leading-relaxed space-y-2 list-decimal list-inside">
                <li>
                  In <strong>Chrome or Edge</strong>, click the install icon in the right side of the address bar.
                </li>
                <li>
                  In <strong>Safari on Mac</strong>, choose <strong>File → Add to Dock</strong>.
                </li>
              </ol>
            )}

            <button
              type="button"
              onClick={() => setInstallGuide(null)}
              className="w-full h-10 rounded-full bg-white hover:bg-white/90 text-black text-[13px] font-bold transition cursor-pointer"
            >
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
