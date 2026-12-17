import React from 'react';

interface PassportIconProps {
  className?: string;
}

export const PassportIcon: React.FC<PassportIconProps> = ({ className = 'w-5 h-5' }) => {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <rect x="5" y="2.5" width="14" height="19" rx="2.5" />
      <circle cx="12" cy="10.2" r="3.2" />
      <path d="M8.8 10.2h6.4" />
      <path d="M12 7a4.8 4.8 0 0 0 0 6.4" />
      <path d="M12 7a4.8 4.8 0 0 1 0 6.4" />
      <path d="M8.5 17h7" />
    </svg>
  );
};
