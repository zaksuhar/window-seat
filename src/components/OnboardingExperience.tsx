import React from 'react';
import { Search, Eye, Bell, Sparkles, Compass, X } from 'lucide-react';
import { WindowSeatLogo } from './WindowSeatLogo';

interface OnboardingExperienceProps {
  mode: 'inline' | 'modal';
  onExploreRoute: () => void;
  onTrySampleFlight: () => void;
  onSkipToMap?: () => void;
  onClose?: () => void;
}

export const OnboardingExperience: React.FC<OnboardingExperienceProps> = ({
  mode,
  onExploreRoute,
  onTrySampleFlight,
  onSkipToMap,
  onClose,
}) => {
  const content = (
    <div className="space-y-4">
      {/* Hero Card */}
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
        <div className="space-y-2.5 pt-1">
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
                Look out the Left, Right, or Cockpit over real 3D mountains, coastlines, and skylines before boarding.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3 rounded-2xl bg-white/[0.04] border border-white/[0.07] p-3">
            <div className="w-8 h-8 rounded-xl bg-white/[0.08] flex items-center justify-center text-[#30D158] shrink-0">
              <Bell className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="text-[13px] font-bold text-white leading-snug">
                Real-Time In-Flight Notifications
              </div>
              <p className="text-[11.5px] text-white/60 leading-snug mt-0.5">
                Sync live ADS-B alerts on plane Wi-Fi, or cache your route offline for Airplane Mode.
              </p>
            </div>
          </div>
        </div>

        {/* Instant CTAs */}
        <div className="space-y-2 pt-1">
          <button
            type="button"
            onClick={onExploreRoute}
            className="w-full min-h-[44px] px-5 rounded-full bg-white hover:bg-white/90 active:scale-[0.98] text-black text-[13.5px] font-bold flex items-center justify-center gap-2 transition"
          >
            <Search className="w-4 h-4" />
            <span>Explore a Route</span>
          </button>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={onTrySampleFlight}
              className="min-h-[40px] px-3.5 rounded-full bg-white/[0.09] hover:bg-white/[0.16] border border-white/12 active:scale-[0.98] text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition"
            >
              <Sparkles className="w-3.5 h-3.5 text-[#FACC15]" />
              <span>Try Sample Flight</span>
            </button>
            <button
              type="button"
              onClick={onSkipToMap ?? onClose}
              className="min-h-[40px] px-3.5 rounded-full bg-white/[0.05] hover:bg-white/[0.12] border border-white/[0.08] active:scale-[0.98] text-white/80 text-xs font-semibold flex items-center justify-center gap-1.5 transition"
            >
              <Compass className="w-3.5 h-3.5 text-white/70" />
              <span>Skip to Map</span>
            </button>
          </div>
        </div>
      </div>

      {/* Authentic Founder Note */}
      <div className="px-2 text-center">
        <p className="text-[11px] text-white/45 leading-relaxed italic">
          &ldquo;Insatiably curious about exploring the world — and one of the best ways is meticulously choosing window seats to catch unforgettable vantage points flying in and out of places. Built to help you do the same.&rdquo;
        </p>
      </div>
    </div>
  );

  if (mode === 'modal') {
    return (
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
    );
  }

  return <div className="px-4 py-5">{content}</div>;
};
