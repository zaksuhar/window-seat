import React, { useEffect, useState } from 'react';
import { Bot, Check, ChevronDown, Copy, ExternalLink, X } from 'lucide-react';

interface AgentsModalProps {
  onClose: () => void;
}

interface AgentOption {
  id: string;
  name: string;
  url: string;
  accent: string;
  renderIcon: () => React.ReactNode;
}

const AGENT_PROMPT_TEXT =
  "Before every flight, check WindowSeat (https://zaksuhar.github.io/window-seat/?from={ORIGIN}&to={DEST}&date={YYYY-MM-DD}) and pull the LEFT (A) vs. RIGHT (F/K) ratings for both Sights (best route views) and Sleep (shade and low glare for that date, time, and direction). For flights I'm searching, recommend the best side and seat to book before I buy; for flights I've booked, check my email and calendar and proactively send one short briefing per flight leading with the verdict (LEFT or RIGHT, sleep or sights, and whether to move)—naming the better seat and why if I'm on the wrong side, or giving a chronological window-sights preview with rough timing and a WindowSeat link if my seat is already right.";

const AGENT_OPTIONS: AgentOption[] = [
  {
    id: 'gemini',
    name: 'Gemini',
    url: 'https://gemini.google.com/app',
    accent: 'from-[#4285F4]/20 via-[#EA4335]/12 to-[#34A853]/15',
    renderIcon: () => (
      <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" aria-hidden="true">
        <defs>
          <clipPath id="wsGeminiSparkleClip">
            <path d="M12 1.2C12.7 1.2 13.1 4.4 14.9 7.8C16.7 11.2 22.8 11.3 22.8 12C22.8 12.7 16.7 12.8 14.9 16.2C13.1 19.6 12.7 22.8 12 22.8C11.3 22.8 10.9 19.6 9.1 16.2C7.3 12.8 1.2 12.7 1.2 12C1.2 11.3 7.3 11.2 9.1 7.8C10.9 4.4 11.3 1.2 12 1.2Z" />
          </clipPath>
          <radialGradient id="wsGemBlue" cx="72%" cy="50%" r="58%">
            <stop offset="0%" stopColor="#2563EB" />
            <stop offset="65%" stopColor="#4285F4" />
            <stop offset="100%" stopColor="#60A5FA" />
          </radialGradient>
          <radialGradient id="wsGemRed" cx="46%" cy="18%" r="48%">
            <stop offset="0%" stopColor="#EA4335" stopOpacity="1" />
            <stop offset="55%" stopColor="#EA4335" stopOpacity="0.82" />
            <stop offset="100%" stopColor="#EA4335" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="wsGemYellow" cx="14%" cy="52%" r="46%">
            <stop offset="0%" stopColor="#FACC15" stopOpacity="1" />
            <stop offset="52%" stopColor="#FBBC04" stopOpacity="0.88" />
            <stop offset="100%" stopColor="#FBBC04" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="wsGemGreen" cx="46%" cy="84%" r="48%">
            <stop offset="0%" stopColor="#34A853" stopOpacity="1" />
            <stop offset="55%" stopColor="#34A853" stopOpacity="0.84" />
            <stop offset="100%" stopColor="#34A853" stopOpacity="0" />
          </radialGradient>
        </defs>
        <g clipPath="url(#wsGeminiSparkleClip)">
          <rect width="24" height="24" fill="url(#wsGemBlue)" />
          <rect width="24" height="24" fill="url(#wsGemRed)" />
          <rect width="24" height="24" fill="url(#wsGemGreen)" />
          <rect width="24" height="24" fill="url(#wsGemYellow)" />
        </g>
      </svg>
    ),
  },
  {
    id: 'chatgpt',
    name: 'ChatGPT',
    url: `https://chatgpt.com/?q=${encodeURIComponent(AGENT_PROMPT_TEXT)}`,
    accent: 'from-[#10A37F]/20 to-[#10A37F]/5',
    renderIcon: () => (
      <svg viewBox="0 0 24 24" className="w-5 h-5 text-white" fill="currentColor" aria-hidden="true">
        <path d="M22.282 9.821a5.985 5.985 0 0 0-.516-4.91 6.046 6.046 0 0 0-6.51-2.9A6.065 6.065 0 0 0 4.981 4.18a5.985 5.985 0 0 0-3.998 2.9 6.046 6.046 0 0 0 .743 7.097 5.98 5.98 0 0 0 .51 4.911 6.051 6.051 0 0 0 6.515 2.9A5.985 5.985 0 0 0 13.26 24a6.056 6.056 0 0 0 5.772-4.206 5.99 5.99 0 0 0 3.997-2.9 6.056 6.056 0 0 0-.747-7.073zM13.26 22.43a4.476 4.476 0 0 1-2.876-1.04l.141-.081 4.779-2.758a.795.795 0 0 0 .392-.681v-6.737l2.02 1.168a.071.071 0 0 1 .038.052v5.583a4.504 4.504 0 0 1-4.494 4.494zM3.6 18.304a4.47 4.47 0 0 1-.535-3.014l.142.085 4.783 2.759a.771.771 0 0 0 .78 0l5.843-3.369v2.332a.08.08 0 0 1-.033.062L9.74 19.95a4.5 4.5 0 0 1-6.14-1.646zM2.34 7.896a4.485 4.485 0 0 1 2.366-1.973V11.6a.766.766 0 0 0 .388.676l5.815 3.355-2.02 1.168a.076.076 0 0 1-.071 0l-4.83-2.786A4.504 4.504 0 0 1 2.34 7.872zm16.597 3.855l-5.833-3.387L15.119 7.2a.076.076 0 0 1 .071 0l4.83 2.791a4.494 4.494 0 0 1-.676 8.105v-5.678a.79.79 0 0 0-.407-.667zm2.01-3.023l-.141-.085-4.774-2.782a.776.776 0 0 0-.785 0L9.409 9.23V6.897a.066.066 0 0 1 .028-.061l4.83-2.787a4.5 4.5 0 0 1 6.68 4.66zm-12.64 4.135l-2.02-1.164a.08.08 0 0 1-.038-.057V6.075a4.5 4.5 0 0 1 7.375-3.453l-.142.08L8.704 5.46a.795.795 0 0 0-.393.681zm1.097-2.365l2.602-1.5 2.607 1.5v2.999l-2.597 1.5-2.607-1.5z" />
      </svg>
    ),
  },
  {
    id: 'claude',
    name: 'Claude',
    url: 'https://claude.ai/new',
    accent: 'from-[#D97757]/25 to-[#D97757]/5',
    renderIcon: () => (
      <svg viewBox="0 0 24 24" className="w-5 h-5 text-[#D97757]" fill="currentColor" aria-hidden="true">
        <path d="M12 2.2l1.35 6.85 5.45-4.3-3.15 6.2 6.85 1.05-6.85 1.05 3.15 6.2-5.45-4.3L12 21.8l-1.35-6.85-5.45 4.3 3.15-6.2L1.5 12l6.85-1.05-3.15-6.2 5.45 4.3L12 2.2z" />
      </svg>
    ),
  },
  {
    id: 'perplexity',
    name: 'Perplexity',
    url: `https://www.perplexity.ai/search?q=${encodeURIComponent(AGENT_PROMPT_TEXT)}`,
    accent: 'from-[#20B8CD]/25 to-[#20B8CD]/5',
    renderIcon: () => (
      <svg viewBox="0 0 24 24" className="w-5 h-5 text-[#20B8CD]" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 2v20" />
        <path d="M12 8L6 3.5V10H3.5v8.5H8V14l4-3.5" />
        <path d="M12 8l6-4.5V10h2.5v8.5H16V14l-4-3.5" />
        <path d="M8 18.5v2.5l4-3.5 4 3.5v-2.5" />
      </svg>
    ),
  },
  {
    id: 'grok',
    name: 'Grok',
    url: 'https://grok.com',
    accent: 'from-white/15 to-white/5',
    renderIcon: () => (
      <svg viewBox="0 0 24 24" className="w-5 h-5 text-white" fill="none" aria-hidden="true">
        <path
          d="M17.8 6.2A8.5 8.5 0 1 0 20.5 12c0-1.2-.25-2.35-.7-3.4"
          stroke="currentColor"
          strokeWidth="2.1"
          strokeLinecap="round"
        />
        <path
          d="M6.5 17.5L19.5 4.5"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
        />
      </svg>
    ),
  },
  {
    id: 'muse',
    name: 'Muse',
    url: 'https://muse.ai',
    accent: 'from-[#0055FF]/25 to-[#0088FF]/10',
    renderIcon: () => (
      <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" aria-hidden="true">
        <defs>
          <linearGradient id="wsMuseBlue" x1="2" y1="6" x2="22" y2="18" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#0044EE" />
            <stop offset="55%" stopColor="#0066FF" />
            <stop offset="100%" stopColor="#0A84FF" />
          </linearGradient>
        </defs>
        <path
          d="M3.2 11.4C4.7 8.4 6.1 6.3 6.9 6.5C7.6 6.7 6.3 16.5 6.8 16.9C7.4 17.3 10.7 7.6 11.6 7.8C12.4 8.0 11.3 16.7 11.9 17.0C12.6 17.4 15.8 9.2 16.7 9.4C17.5 9.6 16.5 16.9 17.2 17.1C18.0 17.3 19.6 14.2 20.8 12.6"
          stroke="url(#wsMuseBlue)"
          strokeWidth="2.45"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    ),
  },
  {
    id: 'instinct',
    name: 'Instinct',
    url: 'https://instinct.ai',
    accent: 'from-[#FACC15]/20 to-[#FF9F0A]/10',
    renderIcon: () => (
      <svg viewBox="0 0 24 24" className="w-5 h-5 text-[#FACC15]" fill="none" aria-hidden="true">
        <path
          d="M13 2L4.5 13.5H11.5L10.5 22L19.5 10.5H12.5L13 2Z"
          fill="currentColor"
        />
      </svg>
    ),
  },
  {
    id: 'lindy',
    name: 'Lindy',
    url: 'https://chat.lindy.ai',
    accent: 'from-[#A78BFA]/25 to-[#F472B6]/10',
    renderIcon: () => (
      <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" aria-hidden="true">
        <defs>
          <linearGradient id="wsLindyGrad" x1="3" y1="3" x2="21" y2="21" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#A78BFA" />
            <stop offset="100%" stopColor="#F472B6" />
          </linearGradient>
        </defs>
        <path
          d="M7 4.5v13a2 2 0 0 0 2 2h8.5"
          stroke="url(#wsLindyGrad)"
          strokeWidth="2.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="16.5" cy="7.5" r="2.6" fill="url(#wsLindyGrad)" />
      </svg>
    ),
  },
];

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

export const AgentsModal: React.FC<AgentsModalProps> = ({ onClose }) => {
  const [copiedPrimary, setCopiedPrimary] = useState(false);
  const [copiedPreview, setCopiedPreview] = useState(false);
  const [showPromptPreview, setShowPromptPreview] = useState(false);
  const [agentToast, setAgentToast] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const handleCopyPrimary = async () => {
    await copyTextSafe(AGENT_PROMPT_TEXT);
    setCopiedPrimary(true);
    window.setTimeout(() => setCopiedPrimary(false), 2000);
  };

  const handleCopyPreview = async () => {
    await copyTextSafe(AGENT_PROMPT_TEXT);
    setCopiedPreview(true);
    window.setTimeout(() => setCopiedPreview(false), 2000);
  };

  const handleAgentClick = async (agent: AgentOption) => {
    await copyTextSafe(AGENT_PROMPT_TEXT);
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
        className="w-full sm:max-w-xl max-h-[88dvh] overflow-y-auto sheet-scroll rounded-t-[28px] sm:rounded-[28px] bg-[#111319]/92 backdrop-blur-2xl border-t sm:border border-white/15 shadow-[0_24px_80px_rgba(0,0,0,0.85)] p-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] space-y-4"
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

        {/* 8 AI Agent Cards Grid (Clean 2-Column Layout so names like Perplexity never truncate with ...) */}
        <div className="grid grid-cols-2 gap-2.5">
          {AGENT_OPTIONS.map((agent) => (
            <a
              key={agent.id}
              href={agent.url}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => handleAgentClick(agent)}
              className={`group rounded-2xl bg-gradient-to-br ${agent.accent} hover:brightness-125 border border-white/12 hover:border-white/25 p-2.5 flex items-center justify-between gap-2 transition active:scale-[0.97]`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-8 h-8 rounded-xl bg-black/45 border border-white/10 flex items-center justify-center shrink-0">
                  {agent.renderIcon()}
                </span>
                <span className="text-xs sm:text-[13px] font-semibold text-white whitespace-nowrap">
                  {agent.name}
                </span>
              </div>
              <ExternalLink className="w-3.5 h-3.5 text-white/40 group-hover:text-white/80 shrink-0 transition" />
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

        {/* Collapsible Prompt Preview (keeps modal 1-screen on iPhone!) */}
        <div className="pt-0.5">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setShowPromptPreview((v) => !v)}
              className="flex items-center gap-1.5 text-[11px] font-semibold text-white/55 hover:text-white/85 transition"
            >
              <span>{showPromptPreview ? 'Hide prompt preview' : 'Preview prompt each agent uses'}</span>
              <ChevronDown
                className={`w-3.5 h-3.5 transition-transform duration-200 ${
                  showPromptPreview ? 'rotate-180' : ''
                }`}
              />
            </button>
            {showPromptPreview && (
              <button
                type="button"
                onClick={handleCopyPreview}
                className="px-2.5 py-1 rounded-full bg-white/[0.08] hover:bg-white/[0.15] text-[11px] font-semibold text-white/85 flex items-center gap-1 active:scale-95 transition"
              >
                {copiedPreview ? (
                  <>
                    <Check className="w-3 h-3 text-[#30D158]" />
                    <span className="text-[#30D158]">Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3 h-3" />
                    <span>Copy</span>
                  </>
                )}
              </button>
            )}
          </div>
          {showPromptPreview && (
            <div className="mt-2 rounded-2xl bg-black/55 border border-white/12 p-3.5 text-xs text-white/80 leading-relaxed whitespace-pre-line select-all">
              {AGENT_PROMPT_TEXT}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
