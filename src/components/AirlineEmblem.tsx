import React from 'react';

interface AirlineEmblemProps {
  airlineCode: string;
  brandColor?: string;
  size?: 'sm' | 'md' | 'lg';
  isPreview?: boolean;
}

interface AirlineBrandMeta {
  letter: string;
  bg: string;
  text: string;
}

const AIRLINE_BRANDS: Record<string, AirlineBrandMeta> = {
  AS: { letter: 'A', bg: '#0065A4', text: '#FFFFFF' }, // Alaska Airlines
  DL: { letter: 'D', bg: '#C8102E', text: '#FFFFFF' }, // Delta Air Lines
  AA: { letter: 'A', bg: '#0078D2', text: '#FFFFFF' }, // American Airlines
  UA: { letter: 'U', bg: '#005DAA', text: '#FFFFFF' }, // United Airlines
  WN: { letter: 'S', bg: '#304CB2', text: '#FFFFFF' }, // Southwest Airlines
  SWA: { letter: 'S', bg: '#304CB2', text: '#FFFFFF' },
  HA: { letter: 'H', bg: '#6B2D7B', text: '#FFFFFF' }, // Hawaiian Airlines
  B6: { letter: 'J', bg: '#003876', text: '#FFFFFF' }, // JetBlue
  NK: { letter: 'S', bg: '#FACC15', text: '#111827' }, // Spirit Airlines
  F9: { letter: 'F', bg: '#15803D', text: '#FFFFFF' }, // Frontier Airlines
  AF: { letter: 'A', bg: '#002157', text: '#FFFFFF' }, // Air France
  BA: { letter: 'B', bg: '#075AAA', text: '#FFFFFF' }, // British Airways
  LH: { letter: 'L', bg: '#05164D', text: '#FFFFFF' }, // Lufthansa
  AC: { letter: 'A', bg: '#D8292F', text: '#FFFFFF' }, // Air Canada
  NH: { letter: 'A', bg: '#13448F', text: '#FFFFFF' }, // ANA
  JL: { letter: 'J', bg: '#CC0000', text: '#FFFFFF' }, // Japan Airlines
  VS: { letter: 'V', bg: '#B91C1C', text: '#FFFFFF' }, // Virgin Atlantic
  SQ: { letter: 'S', bg: '#F59E0B', text: '#111827' }, // Singapore Airlines
  EK: { letter: 'E', bg: '#D71921', text: '#FFFFFF' }, // Emirates
  QF: { letter: 'Q', bg: '#E40000', text: '#FFFFFF' }, // Qantas
  CX: { letter: 'C', bg: '#006564', text: '#FFFFFF' }, // Cathay Pacific
  WS: { letter: 'W', bg: 'rgba(255, 255, 255, 0.14)', text: '#FFFFFF' }, // Window Seat Route Preview
};

export function getAirlineBrandMeta(
  airlineCode: string,
  fallbackBrandColor?: string
): AirlineBrandMeta {
  const code = (airlineCode || '').trim().toUpperCase();
  if (AIRLINE_BRANDS[code]) {
    return AIRLINE_BRANDS[code];
  }
  const cleanColor =
    fallbackBrandColor && fallbackBrandColor.trim() ? fallbackBrandColor.trim() : '#0A84FF';
  const letter = (code.replace(/[^A-Z0-9]/g, '').charAt(0) || 'W').toUpperCase();
  return {
    letter,
    bg: cleanColor,
    text: '#FFFFFF',
  };
}

export const AirlineEmblem: React.FC<AirlineEmblemProps> = ({
  airlineCode,
  brandColor,
  size = 'md',
  isPreview = false,
}) => {
  const meta = isPreview
    ? { letter: 'P', bg: 'rgba(255, 255, 255, 0.14)', text: 'rgba(255, 255, 255, 0.9)' }
    : getAirlineBrandMeta(airlineCode, brandColor);
  const { letter, bg, text } = meta;
  const dim =
    size === 'lg'
      ? 'w-11 h-11 text-[19px]'
      : size === 'sm'
      ? 'w-5 h-5 text-[11px]'
      : 'w-10 h-10 text-[16px]';

  return (
    <div
      className={`${dim} rounded-full shrink-0 flex items-center justify-center border border-white/20 shadow-sm select-none font-display font-extrabold leading-none tracking-tight`}
      style={{
        backgroundColor: bg,
        color: text,
      }}
      aria-label={isPreview ? 'Route preview emblem' : `${airlineCode} emblem`}
    >
      {letter}
    </div>
  );
};
