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
        <clipPath id="wsMinimalWindowClip">
          <rect x="148" y="88" width="216" height="336" rx="108" />
        </clipPath>
      </defs>

      {/* Pure black durable background */}
      <rect width="512" height="512" rx="112" fill="#000000" />

      {/* Geometric yellow triangle mountain peak clipped cleanly inside the window */}
      <g clipPath="url(#wsMinimalWindowClip)">
        <polygon points="136,426 256,228 376,426" fill="#FACC15" />
      </g>

      {/* Crisp blue airplane-window outline */}
      <rect
        x="148"
        y="88"
        width="216"
        height="336"
        rx="108"
        stroke="#38BDF8"
        strokeWidth="28"
      />
    </svg>
  );
};
