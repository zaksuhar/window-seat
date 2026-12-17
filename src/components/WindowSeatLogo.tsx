import React from 'react';

interface WindowSeatLogoProps {
  className?: string;
}

export const WindowSeatLogo: React.FC<WindowSeatLogoProps> = ({ className = 'w-6 h-6' }) => {
  return (
    <svg
      viewBox="0 0 512 512"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <clipPath id="wsLogoWindowClip">
          <rect x="162" y="102" width="188" height="308" rx="94" />
        </clipPath>
        <linearGradient id="wsLogoSkyGrad" x1="256" y1="102" x2="256" y2="410" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#0369A1" />
          <stop offset="0.48" stopColor="#0EA5E9" />
          <stop offset="0.72" stopColor="#1E3A5F" />
          <stop offset="1" stopColor="#0B1120" />
        </linearGradient>
        <linearGradient id="wsLogoMtnMain" x1="256" y1="224" x2="256" y2="410" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#334155" />
          <stop offset="1" stopColor="#0F172A" />
        </linearGradient>
        <linearGradient id="wsLogoMtnBack" x1="256" y1="244" x2="256" y2="410" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#475569" />
          <stop offset="1" stopColor="#1E293B" />
        </linearGradient>
      </defs>

      <rect width="512" height="512" rx="112" fill="#090B0E" />
      <rect x="24" y="24" width="464" height="464" rx="92" stroke="#1E293B" strokeWidth="10" />
      <rect x="144" y="84" width="224" height="344" rx="112" fill="#0F172A" stroke="#38BDF8" strokeWidth="18" />

      <g clipPath="url(#wsLogoWindowClip)">
        <rect x="162" y="102" width="188" height="308" fill="url(#wsLogoSkyGrad)" />
        <path d="M174 204 Q256 144 334 192" stroke="#FACC15" strokeWidth="12" strokeLinecap="round" />
        <circle cx="334" cy="192" r="12" fill="#FACC15" />

        <path d="M236 336 L306 238 L374 336 L374 416 L236 416 Z" fill="url(#wsLogoMtnBack)" />
        <path d="M306 238 L328 270 L314 266 L304 276 L294 265 L284 270 Z" fill="#E0F2FE" />

        <path d="M138 352 L232 216 L326 352 L326 416 L138 416 Z" fill="url(#wsLogoMtnMain)" />
        <path d="M232 216 L138 352 L212 352 L232 216 Z" fill="#475569" opacity="0.55" />
        <path d="M232 216 L262 260 L244 252 L232 266 L218 252 L202 260 Z" fill="#F8FAFC" />
      </g>
    </svg>
  );
};
