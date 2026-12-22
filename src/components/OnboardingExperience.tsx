import React, { useState } from 'react';
import { Search, Eye, Bell, Bot, X, Check, Minus, Layers } from 'lucide-react';
import { WindowSeatLogo } from './WindowSeatLogo';
import { GoogleSignInButton } from './GoogleSignInButton';

const FEATURE_COMPARISON_ROWS: Array<{
  feature: string;
  sublabel: string;
  windowSeat: 'yes' | 'partial' | 'no';
  flighty: 'yes' | 'partial' | 'no';
  bestSeat: 'yes' | 'partial' | 'no';
}> = [
  {
    feature: 'Left vs. Right Scenic & Shade Score',
    sublabel: 'Weighted by real sightlines, sun glare & golden hour',
    windowSeat: 'yes',
    flighty: 'no',
    bestSeat: 'partial',
  },
  {
    feature: 'Curated 3D Landmark Timeline',
    sublabel: 'Timed sights with Left/Right side & viewing angle',
    windowSeat: 'yes',
    flighty: 'no',
    bestSeat: 'no',
  },
  {
    feature: 'Interactive 3D Map & Window Preview',
    sublabel: '3D buildings, terrain & Left/Right/Chase flyovers',
    windowSeat: 'yes',
    flighty: 'partial',
    bestSeat: 'no',
  },
  {
    feature: 'Live Sun Glare, Golden Hour & Aurora',
    sublabel: 'Real-time cabin sun path + NOAA Kp aurora belt',
    windowSeat: 'yes',
    flighty: 'no',
    bestSeat: 'no',
  },
  {
    feature: 'Wind-Driven Runway Approach Views',
    sublabel: 'Live METAR wind alignment for climb & landing',
    windowSeat: 'yes',
    flighty: 'no',
    bestSeat: 'no',
  },
  {
    feature: 'Offline Airplane-Mode Guide + GPS',
    sublabel: 'Works at 35,000 ft with zero cabin Wi-Fi',
    windowSeat: 'yes',
    flighty: 'partial',
    bestSeat: 'no',
  },
  {
    feature: 'Flight Tracking, Logging & Stats',
    sublabel: 'Live ADS-B position, passport & flight history',
    windowSeat: 'yes',
    flighty: 'yes',
    bestSeat: 'no',
  },
  {
    feature: 'AI Agent Pre-Flight Briefings',
    sublabel: '1-tap prompt for Gemini, ChatGPT, Claude & more',
    windowSeat: 'yes',
    flighty: 'no',
    bestSeat: 'no',
  },
  {
    feature: 'Cabin Seat Pitch & Legroom Diagrams',
    sublabel: 'Aircraft-specific seat letters & row layouts',
    windowSeat: 'partial',
    flighty: 'no',
    bestSeat: 'yes',
  },
];

export const ONBOARDING_SAMPLE_ROUTES = [
  {
    origin: 'BOO',
    dest: 'SVJ',
    label: 'BOO → SVJ',
    region: 'Norway',
  },
  {
    origin: 'AKL',
    dest: 'ZQN',
    label: 'AKL → ZQN',
    region: 'New Zealand',
  },
  {
    origin: 'HNL',
    dest: 'LIH',
    label: 'HNL → LIH',
    region: 'Hawaiʻi',
  },
] as const;

interface OnboardingExperienceProps {
  mode: 'inline' | 'modal';
  onExploreRoute: () => void;
  onAddToAgent: () => void;
  onSelectSampleRoute: (origin: string, dest: string) => void;
  onSignInWithGoogle: () => void;
  isConnectingGoogle?: boolean;
  onClose?: () => void;
}

export const OnboardingExperience: React.FC<OnboardingExperienceProps> = ({
  mode,
  onExploreRoute,
  onAddToAgent,
  onSelectSampleRoute,
  onSignInWithGoogle,
  isConnectingGoogle = false,
  onClose,
}) => {
  const [showCompareModal, setShowCompareModal] = useState(false);

  const renderCell = (status: 'yes' | 'partial' | 'no', accent = false) => {
    if (status === 'yes') {
      return (
        <span
          className={`inline-flex items-center justify-center w-6 h-6 rounded-full ${
            accent ? 'bg-[#30D158]/20 text-[#30D158]' : 'bg-white/[0.1] text-white/85'
          }`}
          aria-label="Included"
        >
          <Check className="w-3.5 h-3.5 stroke-[2.5]" />
        </span>
      );
    }
    if (status === 'partial') {
      return (
        <span
          className="inline-flex items-center justify-center px-2 py-0.5 rounded-full bg-[#FACC15]/15 text-[#FACC15] text-[10px] font-semibold"
          aria-label="Basic or partial"
        >
          Basic
        </span>
      );
    }
    return (
      <span
        className="inline-flex items-center justify-center w-6 h-6 rounded-full text-white/25"
        aria-label="Not included"
      >
        <Minus className="w-3.5 h-3.5" />
      </span>
    );
  };

  const content = (
    <div className="ios-glass-card rounded-[24px] p-5 space-y-4 relative overflow-hidden">
      {mode === 'modal' && onClose && (
        <button
          type="button"
          onClick={onClose}
          aria-label="Close onboarding"
          className="absolute top-4 right-4 w-8 h-8 rounded-full bg-white/[0.09] hover:bg-white/[0.18] flex items-center justify-center text-white/80 hover:text-white transition"
        >
          <X className="w-4 h-4" />
        </button>
      )}

      <div className="flex items-center gap-2.5">
        <div className="w-9 h-9 rounded-2xl bg-black border border-white/15 flex items-center justify-center shadow-lg shrink-0">
          <WindowSeatLogo className="w-6 h-6" />
        </div>
        <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#38BDF8]">
          Window Seat
        </span>
      </div>

      <div className="space-y-1.5">
        <h2 className="font-display text-[22px] sm:text-[24px] font-bold text-white tracking-tight leading-tight">
          Find the Best Window Seat
        </h2>
        <p className="text-[13px] text-white/70 leading-relaxed">
          Discover unforgettable vantage points flying in and out of every destination — so you never miss the perfect view.
        </p>
      </div>

      {/* 3 Crisp Steps */}
      <div className="space-y-2.5 pt-0.5">
        <div className="flex items-start gap-3 rounded-2xl bg-white/[0.04] border border-white/[0.07] p-3">
          <div className="w-8 h-8 rounded-xl bg-white/[0.08] flex items-center justify-center text-[#38BDF8] shrink-0">
            <Search className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="text-[13px] font-bold text-white leading-snug">
              Search Before You Book
            </div>
            <p className="text-[11.5px] text-white/60 leading-snug mt-0.5">
              Compare Left vs. Right sights, live sun glare, and wing-free rows before picking your seat.
            </p>
          </div>
        </div>

        <div className="flex items-start gap-3 rounded-2xl bg-white/[0.04] border border-white/[0.07] p-3">
          <div className="w-8 h-8 rounded-xl bg-white/[0.08] flex items-center justify-center text-[#FACC15] shrink-0">
            <Eye className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="text-[13px] font-bold text-white leading-snug">
              Preview in 3D Maps
            </div>
            <p className="text-[11.5px] text-white/60 leading-snug mt-0.5">
              Look out the Left, Right, or Chase view over real 3D mountains, coastlines, and skylines before boarding.
            </p>
          </div>
        </div>

        <div className="flex items-start gap-3 rounded-2xl bg-white/[0.04] border border-white/[0.07] p-3">
          <div className="w-8 h-8 rounded-xl bg-white/[0.08] flex items-center justify-center text-[#30D158] shrink-0">
            <Bell className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="text-[13px] font-bold text-white leading-snug">
              In-Flight Notifications
            </div>
            <p className="text-[11.5px] text-white/60 leading-snug mt-0.5">
              Sync live real-time alerts on plane Wi-Fi, or cache your route offline for Airplane Mode.
            </p>
          </div>
        </div>
      </div>

      {/* Primary Action Buttons: Explore a Route + Add to Your Agent + Sign in with Google */}
      <div className="space-y-2 pt-1">
        <button
          type="button"
          onClick={onExploreRoute}
          className="w-full min-h-[44px] px-5 rounded-full bg-white hover:bg-white/90 active:scale-[0.98] text-black text-[13.5px] font-bold flex items-center justify-center gap-2 transition"
        >
          <Search className="w-4 h-4" />
          <span>Explore a Route</span>
        </button>

        <button
          type="button"
          onClick={onAddToAgent}
          className="w-full min-h-[44px] px-5 rounded-full bg-white hover:bg-white/90 active:scale-[0.98] text-black text-[13.5px] font-bold flex items-center justify-center gap-2 transition"
        >
          <Bot className="w-4 h-4" />
          <span>Add to Your Agent</span>
        </button>

        <GoogleSignInButton
          onClick={onSignInWithGoogle}
          loading={isConnectingGoogle}
          label="Sign in with Google"
        />

        <div className="flex justify-center pt-1">
          <button
            type="button"
            onClick={() => setShowCompareModal(true)}
            className="px-3.5 py-1.5 rounded-full bg-white/[0.06] hover:bg-white/[0.13] border border-white/[0.12] active:scale-[0.97] text-[11.5px] font-semibold text-white/80 hover:text-white inline-flex items-center gap-1.5 transition"
          >
            <Layers className="w-3.5 h-3.5 text-[#38BDF8]" />
            <span>Compare Features</span>
          </button>
        </div>
      </div>

      {/* 3 Iconic Clickable Sample Routes in Subtle Grey */}
      <div className="pt-1.5 border-t border-white/[0.08] space-y-2">
        <div className="text-[10.5px] font-semibold uppercase tracking-wider text-white/45 text-center">
          Popular Scenic Sample Routes
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          {ONBOARDING_SAMPLE_ROUTES.map((route) => (
            <button
              key={route.label}
              type="button"
              onClick={() => onSelectSampleRoute(route.origin, route.dest)}
              className="px-2 py-2 rounded-2xl bg-white/[0.06] hover:bg-white/[0.13] border border-white/[0.08] active:scale-[0.97] text-center transition"
            >
              <div className="text-[11px] font-bold font-mono-tabular text-white/85 whitespace-nowrap">
                {route.label}
              </div>
              <div className="text-[10px] text-white/50 mt-0.5 whitespace-nowrap">
                {route.region}
              </div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );

  const compareModal = showCompareModal ? (
    <div
      onClick={() => setShowCompareModal(false)}
      className="fixed inset-0 z-[90] bg-black/80 backdrop-blur-xl flex items-center justify-center p-3 sm:p-5 overflow-y-auto"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[540px] ios-glass-card rounded-[26px] p-4 sm:p-5 space-y-3.5 border border-white/15 shadow-2xl my-auto"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="text-[10.5px] font-bold uppercase tracking-[0.14em] text-[#38BDF8]">
              Feature Comparison
            </div>
            <h3 className="font-display text-[19px] sm:text-[21px] font-bold text-white tracking-tight leading-tight mt-0.5">
              How Window Seat Compares
            </h3>
            <p className="text-[11.5px] text-white/60 mt-0.5 leading-snug">
              Built for what happens outside your window — complementing trackers and cabin seat diagrams.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowCompareModal(false)}
            aria-label="Close feature comparison"
            className="w-8 h-8 rounded-full bg-white/[0.09] hover:bg-white/[0.18] flex items-center justify-center text-white/80 hover:text-white transition shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 3-Column Comparison Matrix: Window Seat vs Flighty vs Best Seat Websites */}
        <div className="rounded-2xl bg-white/[0.03] border border-white/[0.09] overflow-hidden">
          <div className="grid grid-cols-[minmax(0,1.65fr)_repeat(3,minmax(0,0.72fr))] items-end gap-1 px-3 py-2.5 bg-white/[0.04] border-b border-white/[0.08] text-center">
            <div className="text-left text-[10px] font-semibold uppercase tracking-wider text-white/45">
              Capability
            </div>
            <div className="flex flex-col items-center gap-0.5">
              <span className="text-[11px] font-bold text-[#30D158] leading-tight">
                Window Seat
              </span>
              <span className="text-[9px] text-white/45 leading-none">3D Scenic Guide</span>
            </div>
            <div className="flex flex-col items-center gap-0.5">
              <span className="text-[11px] font-semibold text-white/85 leading-tight">
                Flighty
              </span>
              <span className="text-[9px] text-white/45 leading-none">Tracking &amp; Stats</span>
            </div>
            <div className="flex flex-col items-center gap-0.5">
              <span className="text-[11px] font-semibold text-white/85 leading-tight">
                Seat Sites
              </span>
              <span className="text-[9px] text-white/45 leading-none">Static Seat Maps</span>
            </div>
          </div>

          <div className="divide-y divide-white/[0.06] max-h-[55dvh] overflow-y-auto sheet-scroll">
            {FEATURE_COMPARISON_ROWS.map((row) => (
              <div
                key={row.feature}
                className="grid grid-cols-[minmax(0,1.65fr)_repeat(3,minmax(0,0.72fr))] items-center gap-1 px-3 py-2.5 text-center"
              >
                <div className="text-left pr-1.5">
                  <div className="text-[11.5px] font-semibold text-white leading-snug">
                    {row.feature}
                  </div>
                  <div className="text-[10px] text-white/50 leading-tight mt-0.5">
                    {row.sublabel}
                  </div>
                </div>
                <div className="flex justify-center">{renderCell(row.windowSeat, true)}</div>
                <div className="flex justify-center">{renderCell(row.flighty)}</div>
                <div className="flex justify-center">{renderCell(row.bestSeat)}</div>
              </div>
            ))}
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 pt-0.5">
          <span className="text-[10px] text-white/45 leading-snug">
            Seat Sites include SeatMap, SeatGuru alternatives &amp; one-line side checkers.
          </span>
          <button
            type="button"
            onClick={() => {
              setShowCompareModal(false);
              onExploreRoute();
            }}
            className="px-4 py-2 rounded-full bg-white hover:bg-white/90 text-black text-[11.5px] font-bold transition whitespace-nowrap shrink-0"
          >
            Try a Route
          </button>
        </div>
      </div>
    </div>
  ) : null;

  if (mode === 'modal') {
    return (
      <>
        <div
          onClick={onClose}
          className="fixed inset-0 z-[75] bg-black/80 backdrop-blur-xl flex items-center justify-center p-4 overflow-y-auto"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[440px] my-auto"
          >
            {content}
          </div>
        </div>
        {compareModal}
      </>
    );
  }

  return (
    <>
      <div className="px-4 py-5">{content}</div>
      {compareModal}
    </>
  );
};
