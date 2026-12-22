import React, { useState } from 'react';
import { Search, Eye, Bell, Bot, X, Layers } from 'lucide-react';
import { WindowSeatLogo } from './WindowSeatLogo';
import { GoogleSignInButton } from './GoogleSignInButton';
import { CompareFeaturesModal } from './CompareFeaturesModal';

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

        <button
          type="button"
          onClick={() => setShowCompareModal(true)}
          className="w-full min-h-[42px] px-5 rounded-full bg-white/[0.07] hover:bg-white/[0.14] border border-white/[0.14] active:scale-[0.98] text-[13px] font-semibold text-white/85 hover:text-white flex items-center justify-center gap-2 transition"
        >
          <Layers className="w-4 h-4 text-[#38BDF8]" />
          <span>Compare Features</span>
        </button>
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
    <CompareFeaturesModal
      onClose={() => setShowCompareModal(false)}
      onExploreRoute={onExploreRoute}
    />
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
