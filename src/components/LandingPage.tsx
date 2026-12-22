import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Bot,
  Check,
  Compass,
  Copy,
  ExternalLink,
  Eye,
  Plane,
  Sparkles,
  Sun,
  WifiOff,
} from 'lucide-react';
import { WindowSeatLogo } from './WindowSeatLogo';

interface LandingPageProps {
  onExploreMap: () => void;
  onSelectRoute: (origin: string, dest: string) => void;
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
    highlight: 'Vestfjorden granite walls & Arctic emerald reefs',
  },
  {
    origin: 'KOA',
    dest: 'HNL',
    title: 'Kona → Honolulu',
    region: 'Hawaiian Islands',
    bestSide: 'RIGHT' as const,
    leftScore: '6.8',
    rightScore: '9.6',
    highlight: 'Haleakalā summit, West Maui ridges & Waikīkī',
  },
  {
    origin: 'AKL',
    dest: 'ZQN',
    title: 'Auckland → Queenstown',
    region: 'Southern Alps, NZ',
    bestSide: 'LEFT' as const,
    leftScore: '9.5',
    rightScore: '8.6',
    highlight: 'Mount Taranaki, Southern Alps & Lake Wakatipu',
  },
  {
    origin: 'LGA',
    dest: 'MKE',
    title: 'New York → Milwaukee',
    region: 'Midtown & Great Lakes',
    bestSide: 'RIGHT' as const,
    leftScore: '7.8',
    rightScore: '8.5',
    highlight: 'Manhattan climb-out, Niagara Falls & Hoan Bridge',
  },
  {
    origin: 'JFK',
    dest: 'LAX',
    title: 'New York → Los Angeles',
    region: 'Transcontinental USA',
    bestSide: 'RIGHT' as const,
    leftScore: '7.4',
    rightScore: '9.2',
    highlight: 'Rockies front range, Grand Canyon & shaded cruise',
  },
  {
    origin: 'SFO',
    dest: 'NRT',
    title: 'San Francisco → Tokyo',
    region: 'Transpacific Rim',
    bestSide: 'RIGHT' as const,
    leftScore: '7.9',
    rightScore: '9.1',
    highlight: 'Golden Gate departure, Aleutian arc & Mount Fuji',
  },
];

type CellState = 'yes' | 'some' | 'basic' | 'no';

const COMPARE_ROWS: Array<{
  label: string;
  windowSeat: CellState;
  flighty: CellState;
  seatSites: CellState;
}> = [
  { label: 'Left vs. right scores', windowSeat: 'yes', flighty: 'no', seatSites: 'some' },
  { label: 'Landmark timeline', windowSeat: 'yes', flighty: 'no', seatSites: 'some' },
  { label: '3D panned sights', windowSeat: 'yes', flighty: 'no', seatSites: 'no' },
  { label: 'Shade & sleep scores', windowSeat: 'yes', flighty: 'no', seatSites: 'some' },
  { label: 'MCP agent guidance', windowSeat: 'yes', flighty: 'no', seatSites: 'some' },
  { label: 'Offline flight guide', windowSeat: 'yes', flighty: 'yes', seatSites: 'no' },
  { label: 'Flight tracking & delays', windowSeat: 'no', flighty: 'yes', seatSites: 'no' },
  { label: 'Cabin seat maps', windowSeat: 'basic', flighty: 'no', seatSites: 'yes' },
];

const AGENT_PROMPT =
  'Before every flight, check Window Seat (https://zaksuhar.github.io/window-seat/) for the best side of the plane. Pull the LEFT (A) vs. RIGHT (F/K) rating for Sights (views along the route) and Sleep (shade and low glare). Apply it to flights I am searching and booked flights in my email/calendar with one short verdict and timed window preview.';

const AGENT_LINKS = [
  { name: 'Gemini', url: 'https://gemini.google.com/app' },
  { name: 'ChatGPT', url: `https://chatgpt.com/?q=${encodeURIComponent(AGENT_PROMPT)}` },
  { name: 'Claude', url: `https://claude.ai/new?q=${encodeURIComponent(AGENT_PROMPT)}` },
  { name: 'Perplexity', url: `https://www.perplexity.ai/?q=${encodeURIComponent(AGENT_PROMPT)}` },
  { name: 'Grok', url: 'https://grok.com' },
];

export const LandingPage: React.FC<LandingPageProps> = ({
  onExploreMap,
  onSelectRoute,
  onOpenAgents,
  initialSection,
}) => {
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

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
    const container = scrollContainerRef.current;
    const el = document.getElementById(id);
    if (container && el) {
      const top = Math.max(0, el.offsetTop - 72);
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
    if (state === 'some' || state === 'basic') {
      return (
        <span className="inline-flex items-center justify-center px-2 py-0.5 rounded-full bg-white/[0.08] text-white/65 text-[10px] font-semibold">
          {state === 'some' ? 'Some' : 'Basic'}
        </span>
      );
    }
    return <span className="text-white/25 text-xs font-semibold">×</span>;
  };

  return (
    <div
      ref={scrollContainerRef}
      style={{ WebkitOverflowScrolling: 'touch' }}
      className="fixed inset-0 z-[100] w-full h-[100dvh] bg-[#080D16] text-[#F1F5F9] overflow-y-auto overflow-x-hidden overscroll-y-contain selection:bg-[#38BDF8]/30"
    >
      {/* Sticky Flighty-Style Top Navigation Bar */}
      <header className="sticky top-0 z-40 bg-[#080D16]/85 backdrop-blur-xl border-b border-[#263548]/60">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => scrollToSection('overview')}
            className="flex items-center gap-2.5 cursor-pointer"
          >
            <div className="w-8 h-8 rounded-xl bg-[#0E1623] border border-[#263548] flex items-center justify-center">
              <WindowSeatLogo className="w-5 h-5" />
            </div>
            <span className="font-display text-[15px] font-bold tracking-tight text-white">
              Window Seat
            </span>
          </button>

          <nav className="hidden md:flex items-center gap-7 text-[13px] font-medium text-[#94A3B8]">
            <button
              type="button"
              onClick={() => scrollToSection('overview')}
              className="hover:text-white transition cursor-pointer"
            >
              Overview
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('routes')}
              className="hover:text-white transition cursor-pointer"
            >
              Routes
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('compare')}
              className="hover:text-white transition cursor-pointer"
            >
              Compare
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('agents')}
              className="hover:text-white transition cursor-pointer"
            >
              Agents
            </button>
          </nav>

          <button
            type="button"
            onClick={onExploreMap}
            className="h-9 px-4 rounded-full bg-white hover:bg-white/90 active:scale-[0.97] text-black text-[12.5px] font-bold inline-flex items-center gap-1.5 shadow-lg transition cursor-pointer whitespace-nowrap"
          >
            <Compass className="w-3.5 h-3.5" />
            <span>Explore Map</span>
          </button>
        </div>
      </header>

      {/* Hero Section — Flighty Dark Mode Composition */}
      <section id="overview" className="relative pt-14 sm:pt-20 pb-20 px-4 sm:px-6 overflow-hidden">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-0 left-1/2 -translate-x-1/2 w-[780px] h-[420px] rounded-full bg-[#38BDF8]/[0.08] blur-[120px]"
        />

        <div className="max-w-4xl mx-auto text-center space-y-5 relative z-10">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#141F2E] border border-[#263548] text-[11px] font-semibold text-[#38BDF8]">
            <Sparkles className="w-3 h-3" />
            <span>3D Scenic Flight Path Guide</span>
          </div>

          <h1 className="font-display text-[38px] sm:text-[56px] font-bold tracking-[-0.03em] text-white leading-[1.05]">
            Window Seat
          </h1>

          <p className="max-w-2xl mx-auto text-[15px] sm:text-[17px] text-[#94A3B8] leading-relaxed">
            Pick the best side before you book and never miss a sight in flight.
          </p>

          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={onExploreMap}
              className="h-12 px-7 rounded-full bg-white hover:bg-white/90 active:scale-[0.98] text-black text-[14px] font-bold inline-flex items-center gap-2 shadow-[0_12px_36px_rgba(56,189,248,0.22)] transition cursor-pointer"
            >
              <span>Explore Map</span>
              <ArrowRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onOpenAgents}
              className="h-12 px-6 rounded-full bg-[#141F2E] hover:bg-[#182536] border border-[#263548] active:scale-[0.98] text-white text-[14px] font-semibold inline-flex items-center gap-2 transition cursor-pointer"
            >
              <Bot className="w-4 h-4 text-[#38BDF8]" />
              <span>Add to Your Agent</span>
            </button>
          </div>
        </div>

        {/* Flighty-Style Center Device Frame + Floating Scenic Notification Pills */}
        <div className="max-w-5xl mx-auto mt-14 relative flex items-center justify-center">
          {/* Left Floating Alerts (Desktop) */}
          <div className="hidden lg:flex flex-col gap-3.5 absolute left-0 top-10 w-[265px] z-10">
            <div className="rounded-2xl bg-[#141F2E]/90 border border-[#263548] p-3.5 shadow-xl backdrop-blur-md">
              <div className="flex items-center gap-2 text-[11px] font-bold text-[#38BDF8]">
                <Eye className="w-3.5 h-3.5" />
                <span>← Left Window · In 4m</span>
              </div>
              <div className="text-[13px] font-bold text-white mt-1">Midtown Manhattan Skyline</div>
              <div className="text-[11px] text-[#94A3B8] mt-0.5">
                Look down on climb-out · Clear 3D skyline
              </div>
            </div>

            <div className="rounded-2xl bg-[#141F2E]/85 border border-[#263548] p-3.5 shadow-xl backdrop-blur-md translate-x-4">
              <div className="flex items-center gap-2 text-[11px] font-bold text-[#FBBF24]">
                <Sun className="w-3.5 h-3.5" />
                <span>Shade &amp; Sleep Pick</span>
              </div>
              <div className="text-[13px] font-bold text-white mt-1">Right Window · 92% Shaded</div>
              <div className="text-[11px] text-[#94A3B8] mt-0.5">
                Avoids direct cabin glare across cruise
              </div>
            </div>
          </div>

          {/* Center Phone Mockup */}
          <div
            onClick={onExploreMap}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onExploreMap();
              }
            }}
            className="w-[310px] sm:w-[340px] rounded-[42px] bg-[#0B111C] border-[6px] border-[#1E2B3E] shadow-[0_32px_90px_rgba(0,0,0,0.85)] overflow-hidden cursor-pointer group transition hover:scale-[1.01]"
          >
            {/* Simulated 3D Map Header Inside Phone */}
            <div className="relative h-[195px] bg-gradient-to-b from-[#0A192F] via-[#102542] to-[#080D16] p-4 flex flex-col justify-between overflow-hidden">
              <div className="flex items-center justify-between text-[10px] font-mono-tabular text-white/75">
                <span className="px-2.5 py-1 rounded-full bg-[#080D16]/85 border border-[#263548] font-bold">
                  278° W · 👁 CHASE · 12,800 ft
                </span>
                <span className="px-2 py-0.5 rounded-full bg-[#34D399]/20 text-[#34D399] font-bold">
                  3D
                </span>
              </div>

              {/* Stylized Curved Flight Arc */}
              <svg viewBox="0 0 300 90" className="w-full h-24 overflow-visible">
                <defs>
                  <linearGradient id="lpArc" x1="0" y1="0" x2="1" y2="0">
                    <stop offset="0%" stopColor="#34D399" />
                    <stop offset="50%" stopColor="#38BDF8" />
                    <stop offset="100%" stopColor="#FF9F0A" />
                  </linearGradient>
                </defs>
                <path
                  d="M22,70 Q150,8 278,62"
                  fill="none"
                  stroke="url(#lpArc)"
                  strokeWidth="3"
                  strokeDasharray="5 4"
                />
                <circle cx="22" cy="70" r="4.5" fill="#FFFFFF" />
                <circle cx="96" cy="36" r="4.5" fill="#38BDF8" stroke="#080D16" strokeWidth="1.5" />
                <circle cx="195" cy="34" r="4.5" fill="#FF9F0A" stroke="#080D16" strokeWidth="1.5" />
                <circle cx="278" cy="62" r="4.5" fill="#FFFFFF" />
              </svg>

              <div className="flex items-center justify-between text-[10px] font-bold">
                <span className="px-2 py-0.5 rounded-full bg-white text-black">KOA</span>
                <span className="text-[#94A3B8] font-mono-tabular">Tap to open 3D map</span>
                <span className="px-2 py-0.5 rounded-full bg-white text-black">HNL</span>
              </div>
            </div>

            {/* Simulated Flight Card Inside Phone */}
            <div className="p-4 space-y-3 bg-[#0E1623]">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-[16px] font-bold text-white leading-tight">KOA → HNL</div>
                  <div className="text-[11px] text-[#94A3B8]">Hawaiian Islands · 52m</div>
                </div>
                <div className="flex items-center gap-3 text-right">
                  <div>
                    <div className="text-[15px] font-bold text-[#34D399] leading-none">R</div>
                    <div className="text-[9.5px] text-[#64748B] mt-0.5">Best</div>
                  </div>
                  <div>
                    <div className="text-[15px] font-bold text-white leading-none">6</div>
                    <div className="text-[9.5px] text-[#64748B] mt-0.5">Sights</div>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-xl bg-[#141F2E] border border-[#263548] p-2.5 text-left">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-white">← Left</span>
                    <span className="px-1.5 py-0.5 rounded-full bg-[#FACC15] text-[#1A1400] text-[10px] font-bold font-mono-tabular">
                      6.8
                    </span>
                  </div>
                  <div className="text-[10px] text-[#94A3B8] mt-1.5 leading-snug">
                    Open Pacific horizon &amp; leeward Oʻahu
                  </div>
                </div>
                <div className="rounded-xl bg-[#141F2E] border border-[#34D399]/50 p-2.5 text-left">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-white">Right →</span>
                    <span className="px-1.5 py-0.5 rounded-full bg-[#30D158] text-[#051B0B] text-[10px] font-bold font-mono-tabular">
                      9.6
                    </span>
                  </div>
                  <div className="text-[10px] text-[#94A3B8] mt-1.5 leading-snug">
                    Haleakalā, West Maui &amp; Diamond Head
                  </div>
                </div>
              </div>

              <div className="w-full py-2.5 rounded-full bg-white group-hover:bg-white/90 text-black text-[12px] font-bold text-center transition">
                Launch 3D Flight Preview →
              </div>
            </div>
          </div>

          {/* Right Floating Alerts (Desktop) */}
          <div className="hidden lg:flex flex-col gap-3.5 absolute right-0 top-14 w-[265px] z-10">
            <div className="rounded-2xl bg-[#141F2E]/90 border border-[#263548] p-3.5 shadow-xl backdrop-blur-md">
              <div className="flex items-center gap-2 text-[11px] font-bold text-[#34D399]">
                <Plane className="w-3.5 h-3.5" />
                <span>→ Right Window · Now</span>
              </div>
              <div className="text-[13px] font-bold text-white mt-1">Haleakalā Volcanic Summit</div>
              <div className="text-[11px] text-[#94A3B8] mt-0.5">
                Front-lit · 22,000 ft · Clear sky view
              </div>
            </div>

            <div className="rounded-2xl bg-[#141F2E]/85 border border-[#263548] p-3.5 shadow-xl backdrop-blur-md -translate-x-4">
              <div className="flex items-center gap-2 text-[11px] font-bold text-[#38BDF8]">
                <WifiOff className="w-3.5 h-3.5" />
                <span>Airplane-Mode Ready</span>
              </div>
              <div className="text-[13px] font-bold text-white mt-1">Offline Corridor Cached</div>
              <div className="text-[11px] text-[#94A3B8] mt-0.5">
                Works at 35,000 ft with zero cabin Wi-Fi
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Routes Section */}
      <section id="routes" className="py-16 px-4 sm:px-6 border-t border-[#263548]/50">
        <div className="max-w-5xl mx-auto space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
            <div>
              <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#38BDF8]">
                Iconic Corridors
              </div>
              <h2 className="font-display text-[26px] sm:text-[32px] font-bold text-white tracking-tight mt-1">
                Explore Scenic Routes in 3D
              </h2>
            </div>
            <button
              type="button"
              onClick={onExploreMap}
              className="text-[13px] font-semibold text-[#38BDF8] hover:text-white inline-flex items-center gap-1 transition cursor-pointer"
            >
              <span>Search any route on Earth</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
            {FEATURED_ROUTES.map((r) => (
              <button
                key={`${r.origin}-${r.dest}`}
                type="button"
                onClick={() => onSelectRoute(r.origin, r.dest)}
                className="text-left rounded-2xl bg-[#0E1623] hover:bg-[#141F2E] border border-[#263548] p-4 space-y-2.5 transition active:scale-[0.98] cursor-pointer group"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-[15px] font-bold text-white group-hover:text-[#38BDF8] transition">
                      {r.title}
                    </div>
                    <div className="text-[11.5px] text-[#94A3B8]">{r.region}</div>
                  </div>
                  <span className="px-2 py-0.5 rounded-full bg-[#34D399]/18 text-[#34D399] text-[10.5px] font-bold whitespace-nowrap">
                    {r.bestSide === 'LEFT' ? '← Left' : 'Right →'}
                  </span>
                </div>
                <p className="text-[12px] text-[#94A3B8] leading-snug">{r.highlight}</p>
                <div className="flex items-center justify-between pt-1 text-[11px] font-mono-tabular">
                  <div className="flex items-center gap-1.5">
                    <span className="px-2 py-0.5 rounded-full bg-[#182536] text-white/85 font-semibold">
                      L {r.leftScore}
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-[#182536] text-white/85 font-semibold">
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

      {/* Compare Section */}
      <section id="compare" className="py-16 px-4 sm:px-6 border-t border-[#263548]/50">
        <div className="max-w-3xl mx-auto space-y-6">
          <div className="text-center space-y-2">
            <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#38BDF8]">
              Side by Side
            </div>
            <h2 className="font-display text-[26px] sm:text-[32px] font-bold text-white tracking-tight">
              Compare Window Seat to Others
            </h2>
            <p className="text-[13.5px] text-[#94A3B8]">
              Free to use, no account required, and privacy-first — built for everything outside your window.
            </p>
          </div>

          <div className="rounded-2xl bg-[#0E1623] border border-[#263548] overflow-hidden">
            <div className="grid grid-cols-[minmax(0,1.95fr)_repeat(3,minmax(0,0.58fr))] items-center gap-1 px-4 py-3 bg-[#141F2E] border-b border-[#263548] text-center">
              <div className="text-left text-[10px] font-bold uppercase tracking-[0.1em] text-[#64748B]">
                Feature
              </div>
              <div className="text-[10.5px] font-bold uppercase tracking-wider text-[#34D399]">
                Window Seat
              </div>
              <div className="text-[10.5px] font-semibold uppercase tracking-wider text-[#94A3B8]">
                Flighty
              </div>
              <div className="text-[10.5px] font-semibold uppercase tracking-wider text-[#94A3B8]">
                Seat Sites
              </div>
            </div>
            <div className="divide-y divide-[#263548]/60">
              {COMPARE_ROWS.map((row) => (
                <div
                  key={row.label}
                  className="grid grid-cols-[minmax(0,1.95fr)_repeat(3,minmax(0,0.58fr))] items-center gap-1 px-4 py-3 text-center"
                >
                  <div className="text-left text-[12px] sm:text-[13px] font-medium text-[#F1F5F9] whitespace-nowrap">
                    {row.label}
                  </div>
                  <div className="flex justify-center">{renderCell(row.windowSeat, true)}</div>
                  <div className="flex justify-center">{renderCell(row.flighty)}</div>
                  <div className="flex justify-center">{renderCell(row.seatSites)}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Agents Section */}
      <section id="agents" className="py-16 px-4 sm:px-6 border-t border-[#263548]/50">
        <div className="max-w-3xl mx-auto rounded-[28px] bg-[#0E1623] border border-[#263548] p-6 sm:p-8 space-y-5">
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-1.5">
              <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.14em] text-[#38BDF8]">
                <Bot className="w-3.5 h-3.5" />
                <span>Window Seat for Agents</span>
              </div>
              <h2 className="font-display text-[24px] sm:text-[28px] font-bold text-white tracking-tight">
                Have your AI agent pick the right side automatically.
              </h2>
              <p className="text-[13px] text-[#94A3B8] leading-relaxed">
                Copy one prompt so Gemini, ChatGPT, Claude, Perplexity, or Grok checks Window Seat
                before you book or board.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            {AGENT_LINKS.map((ag) => (
              <a
                key={ag.name}
                href={ag.url}
                target="_blank"
                rel="noopener noreferrer"
                onClick={handleCopyPrompt}
                className="h-9 px-3.5 rounded-full bg-[#141F2E] hover:bg-[#182536] border border-[#263548] text-[12px] font-semibold text-white inline-flex items-center gap-1.5 transition"
              >
                <span>{ag.name}</span>
                <ExternalLink className="w-3 h-3 text-[#94A3B8]" />
              </a>
            ))}
            <button
              type="button"
              onClick={handleCopyPrompt}
              className="h-9 px-4 rounded-full bg-white hover:bg-white/90 text-black text-[12px] font-bold inline-flex items-center gap-1.5 transition cursor-pointer"
            >
              {copiedPrompt ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedPrompt ? 'Copied Prompt' : 'Copy Prompt'}</span>
            </button>
          </div>
        </div>
      </section>

      {/* Clean Footer */}
      <footer className="py-10 px-4 sm:px-6 border-t border-[#263548]/50 text-center">
        <div className="max-w-5xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-4 text-[12px] text-[#64748B]">
          <div className="flex items-center gap-2">
            <WindowSeatLogo className="w-4 h-4" />
            <span>Window Seat · Scenic 3D Flight Path Guide</span>
          </div>
          <div className="flex items-center gap-4">
            <button type="button" onClick={onExploreMap} className="text-[#94A3B8] hover:text-white transition cursor-pointer">
              Explore Map
            </button>
            <button type="button" onClick={onOpenAgents} className="text-[#94A3B8] hover:text-white transition cursor-pointer">
              For Agents
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
};
