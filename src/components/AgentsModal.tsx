import React, { useEffect, useMemo, useState } from 'react';
import { Bot, Check, Copy, ExternalLink, X } from 'lucide-react';
import type { FlightRecord } from '../types/flight';

interface AgentsModalProps {
  activeFlight: FlightRecord | null;
  onClose: () => void;
}

interface AgentOption {
  id: string;
  name: string;
  url: string;
  renderIcon: () => React.ReactNode;
}

const AGENT_OPTIONS: AgentOption[] = [
  {
    id: 'muse',
    name: 'Muse',
    url: 'https://muse.ai',
    renderIcon: () => (
      <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" aria-hidden="true">
        <path
          d="M4 18V6l5.2 6.8L14.4 6v12"
          stroke="currentColor"
          strokeWidth="2.1"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="19" cy="7.5" r="2.2" fill="#38BDF8" />
      </svg>
    ),
  },
  {
    id: 'gemini',
    name: 'Gemini Agent',
    url: 'https://gemini.google.com/app',
    renderIcon: () => (
      <svg viewBox="0 0 24 24" className="w-5 h-5" fill="currentColor" aria-hidden="true">
        <path d="M12 2c.6 5.1 4.9 9.4 10 10-5.1.6-9.4 4.9-10 10-.6-5.1-4.9-9.4-10-10 5.1-.6 9.4-4.9 10-10Z" />
      </svg>
    ),
  },
  {
    id: 'chatgpt',
    name: 'ChatGPT',
    url: 'https://chatgpt.com',
    renderIcon: () => (
      <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true">
        <circle cx="12" cy="12" r="3.2" />
        <path d="M12 3.2a4.4 4.4 0 0 1 4.1 6M19.6 7.6a4.4 4.4 0 0 1-3.1 6.6M19.6 16.4a4.4 4.4 0 0 1-7.2.6M12 20.8a4.4 4.4 0 0 1-4.1-6M4.4 16.4a4.4 4.4 0 0 1 3.1-6.6M4.4 7.6a4.4 4.4 0 0 1 7.2-.6" strokeLinecap="round" />
      </svg>
    ),
  },
  {
    id: 'claude',
    name: 'Claude',
    url: 'https://claude.ai/new',
    renderIcon: () => (
      <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
        <path d="M12 3v18M3 12h18M5.6 5.6l12.8 12.8M18.4 5.6 5.6 18.4" />
      </svg>
    ),
  },
  {
    id: 'grok',
    name: 'Grok Bot',
    url: 'https://grok.com',
    renderIcon: () => (
      <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="12" cy="12" r="8" />
        <path d="M8.5 15.5 16.5 7.5" />
      </svg>
    ),
  },
];

const BASE_AGENT_PROMPT =
  "Before every single flight, be sure to check WindowSeat for a flight pass on the best side of the plane to sleep on (shade/low glare) and for the best sights. Pull the rating for the LEFT (A) vs. RIGHT (F) side and base your recommendation on that for any flights I'm searching for or already have booked.";

async function copyTextSafe(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
    return true;
  } catch {
    return false;
  }
}

export const AgentsModal: React.FC<AgentsModalProps> = ({ activeFlight, onClose }) => {
  const [copiedPrimary, setCopiedPrimary] = useState(false);
  const [copiedPreview, setCopiedPreview] = useState(false);
  const [agentToast, setAgentToast] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const fullPrompt = useMemo(() => {
    if (!activeFlight) return BASE_AGENT_PROMPT;
    const origin = `${activeFlight.origin.city} (${activeFlight.origin.iata})`;
    const destination = `${activeFlight.destination.city} (${activeFlight.destination.iata})`;
    const dateStr = activeFlight.departureDateLabel || activeFlight.departureTimeISO.slice(0, 10);
    return `${BASE_AGENT_PROMPT} Right now, check my flight from ${origin} to ${destination} on ${dateStr}.`;
  }, [activeFlight]);

  const handleCopyPrimary = async () => {
    await copyTextSafe(fullPrompt);
    setCopiedPrimary(true);
    window.setTimeout(() => setCopiedPrimary(false), 2000);
  };

  const handleCopyPreview = async () => {
    await copyTextSafe(fullPrompt);
    setCopiedPreview(true);
    window.setTimeout(() => setCopiedPreview(false), 2000);
  };

  const handleAgentClick = async (agent: AgentOption) => {
    await copyTextSafe(fullPrompt);
    setAgentToast(`Prompt copied! Paste in ${agent.name}`);
    window.setTimeout(() => setAgentToast(null), 2600);
  };

  return (
    <div
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Window Seat for Agents"
      className="fixed inset-0 z-[75] bg-black/68 backdrop-blur-md flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-lg max-h-[88dvh] overflow-y-auto sheet-scroll rounded-t-[30px] sm:rounded-[28px] bg-[#111319]/92 backdrop-blur-2xl border-t sm:border border-white/15 shadow-[0_24px_80px_rgba(0,0,0,0.85)] p-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] space-y-4"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-white/[0.1] border border-white/15 flex items-center justify-center text-white shrink-0">
              <Bot className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-[18px] font-bold text-white tracking-tight leading-tight">
                Window Seat for Agents
              </h2>
              <p className="text-[11.5px] text-white/55 mt-0.5">
                One-tap copy &amp; open for your favorite AI agent
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Window Seat for Agents"
            className="w-9 h-9 rounded-full bg-white/[0.1] hover:bg-white/[0.18] active:scale-95 flex items-center justify-center text-white shrink-0 transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Intro Copy */}
        <p className="text-xs sm:text-[13px] text-white/75 leading-relaxed">
          Connect your favorite AI agent to check WindowSeat before you book or board. Ask it to pull
          left vs. right ratings for sleep (shade) and sights on any flight you&apos;re searching for or
          already have booked.
        </p>

        {/* Agent Copy Toast */}
        {agentToast && (
          <div className="px-3.5 py-2 rounded-full bg-[#30D158]/16 border border-[#30D158]/35 text-[#86EFAC] text-xs font-semibold flex items-center gap-2">
            <Check className="w-3.5 h-3.5 shrink-0" />
            <span>{agentToast}</span>
          </div>
        )}

        {/* 5 AI Agent Cards Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          {AGENT_OPTIONS.map((agent) => (
            <a
              key={agent.id}
              href={agent.url}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => handleAgentClick(agent)}
              className="group rounded-2xl bg-white/[0.06] hover:bg-white/[0.13] border border-white/12 hover:border-white/25 p-3 flex items-center justify-between gap-2 transition active:scale-[0.97]"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-8 h-8 rounded-xl bg-white/[0.09] text-white flex items-center justify-center shrink-0">
                  {agent.renderIcon()}
                </span>
                <span className="text-xs font-semibold text-white truncate">
                  {agent.name}
                </span>
              </div>
              <ExternalLink className="w-3 h-3 text-white/40 group-hover:text-white/80 shrink-0 transition" />
            </a>
          ))}
        </div>

        {/* Full-Width Primary Copy Prompt CTA */}
        <button
          type="button"
          onClick={handleCopyPrimary}
          className={`w-full min-h-[44px] rounded-full font-semibold text-xs sm:text-sm flex items-center justify-center gap-2 active:scale-[0.98] transition ${
            copiedPrimary
              ? 'bg-[#30D158] text-black'
              : 'bg-white text-black hover:bg-white/90'
          }`}
        >
          {copiedPrimary ? (
            <>
              <Check className="w-4 h-4 shrink-0" />
              <span>Copied!</span>
            </>
          ) : (
            <>
              <Copy className="w-4 h-4 shrink-0" />
              <span>Copy Prompt</span>
            </>
          )}
        </button>

        {/* Prompt Preview Section */}
        <div className="space-y-2 pt-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-white/55">
              Prompt each agent will use
            </span>
            <button
              type="button"
              onClick={handleCopyPreview}
              className="px-2.5 py-1 rounded-full bg-white/[0.08] hover:bg-white/[0.15] text-[11px] font-semibold text-white/85 flex items-center gap-1 active:scale-95 transition"
            >
              {copiedPreview ? (
                <>
                  <Check className="w-3 h-3 text-[#30D158]" />
                  <span className="text-[#86EFAC]">Copied</span>
                </>
              ) : (
                <>
                  <Copy className="w-3 h-3" />
                  <span>Copy</span>
                </>
              )}
            </button>
          </div>
          <div className="rounded-2xl bg-black/55 border border-white/12 p-3.5 text-xs text-white/80 leading-relaxed select-all">
            {fullPrompt}
          </div>
        </div>
      </div>
    </div>
  );
};
