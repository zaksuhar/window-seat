import React from 'react';

interface WindowSeatLogoProps {
  className?: string;
}

export const WindowSeatLogo: React.FC<WindowSeatLogoProps> = ({ className = 'w-6 h-6' }) => {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.85}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      {/* Airplane window outline */}
      <rect x="5" y="2.5" width="14" height="19" rx="7" />
      {/* Mountain line across the middle */}
      <path d="M5 13.8L8.6 10.1L11.2 12.7L14.4 9.1L19 13.8" />
    </svg>
  );
};
