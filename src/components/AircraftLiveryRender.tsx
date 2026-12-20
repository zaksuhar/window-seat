import React, { useRef, useState } from 'react';

interface AircraftLiveryRenderProps {
  airlineCode: string;
  brandColor?: string;
  className?: string;
}

interface LiveryPalette {
  tailPrimary: string;
  tailAccent: string;
  belly: string;
  engine: string;
  stripe?: string;
}

function getAirlineLivery(airlineCode: string, fallbackColor?: string): LiveryPalette {
  const code = (airlineCode || '').toUpperCase();
  switch (code) {
    case 'HA': // Hawaiian Airlines: deep purple + magenta flower-accent tail
      return {
        tailPrimary: '#4B1D77',
        tailAccent: '#D91A72',
        belly: '#E2E8F0',
        engine: '#5B21B6',
        stripe: '#D91A72',
      };
    case 'AS': // Alaska Airlines: deep navy + vibrant teal/green swoop
      return {
        tailPrimary: '#01426A',
        tailAccent: '#00B2A9',
        belly: '#E2E8F0',
        engine: '#01426A',
        stripe: '#00B2A9',
      };
    case 'DL': // Delta Air Lines: navy tail + red widget accent
      return {
        tailPrimary: '#003366',
        tailAccent: '#E31837',
        belly: '#1E293B',
        engine: '#003366',
        stripe: '#E31837',
      };
    case 'UA': // United Airlines: Rhapsody blue + sky globe accent
      return {
        tailPrimary: '#002244',
        tailAccent: '#0078D2',
        belly: '#CBD5E1',
        engine: '#005DAA',
        stripe: '#0078D2',
      };
    case 'B6': // JetBlue: deep cobalt + cyan accent
      return {
        tailPrimary: '#00205B',
        tailAccent: '#00A3E0',
        belly: '#00205B',
        engine: '#003876',
        stripe: '#00A3E0',
      };
    case 'AA': // American Airlines: silver mica fuselage + red/blue tail
      return {
        tailPrimary: '#0078D2',
        tailAccent: '#C8102E',
        belly: '#94A3B8',
        engine: '#64748B',
        stripe: '#C8102E',
      };
    case 'LX': // SWISS: crisp red tail + white cross
      return {
        tailPrimary: '#DC2626',
        tailAccent: '#FFFFFF',
        belly: '#E2E8F0',
        engine: '#E2E8F0',
        stripe: '#DC2626',
      };
    case 'BA': // British Airways: navy + red ribbon
      return {
        tailPrimary: '#075AAA',
        tailAccent: '#EF3340',
        belly: '#0F172A',
        engine: '#075AAA',
        stripe: '#EF3340',
      };
    case 'WN': // Southwest: bold blue + yellow/red heart tail
      return {
        tailPrimary: '#304CB2',
        tailAccent: '#FFBF27',
        belly: '#304CB2',
        engine: '#E51D23',
        stripe: '#E51D23',
      };
    default: // Generalized metallic white airliner fallback
      return {
        tailPrimary: fallbackColor || '#38BDF8',
        tailAccent: '#E2E8F0',
        belly: '#CBD5E1',
        engine: '#64748B',
      };
  }
}

export const AircraftLiveryRender: React.FC<AircraftLiveryRenderProps> = ({
  airlineCode,
  brandColor,
  className = 'w-[108px] h-[50px]',
}) => {
  const livery = getAirlineLivery(airlineCode, brandColor);
  const gradId = `ws-fuse-${(airlineCode || 'std').replace(/[^A-Za-z0-9]/g, '')}`;
  const [rot, setRot] = useState<{ x: number; y: number }>({ x: 6, y: -10 });
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    baseX: number;
    baseY: number;
  }>({ active: false, startX: 0, startY: 0, baseX: 6, baseY: -10 });

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
    dragRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      baseX: rot.x,
      baseY: rot.y,
    };
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current.active) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    setRot({
      x: Math.max(-18, Math.min(18, dragRef.current.baseX - dy * 0.4)),
      y: Math.max(-28, Math.min(28, dragRef.current.baseY + dx * 0.5)),
    });
  };

  const onPointerUp = () => {
    dragRef.current.active = false;
    setDragging(false);
  };

  const shiftX = (rot.y / 28) * 3.5;
  const shiftY = (-rot.x / 18) * 2.5;

  return (
    <div
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onDoubleClick={() => setRot({ x: 6, y: -10 })}
      title="Drag to tilt 3D aircraft · Double-click to reset"
      style={{ perspective: '420px' }}
      className={`shrink-0 flex items-center justify-center touch-none select-none ${
        dragging ? 'cursor-grabbing' : 'cursor-grab'
      } ${className}`}
    >
      <div
        style={{
          transform: `rotateX(${rot.x.toFixed(1)}deg) rotateY(${rot.y.toFixed(1)}deg)`,
          transformStyle: 'preserve-3d',
          transition: dragging ? 'none' : 'transform 260ms cubic-bezier(0.22, 1, 0.36, 1)',
        }}
        className="w-full h-full flex items-center justify-center"
      >
        <svg
          viewBox="0 0 132 58"
          className="w-full h-full drop-shadow-[0_8px_14px_rgba(0,0,0,0.72)]"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#FFFFFF" />
              <stop offset="55%" stopColor="#E2E8F0" />
              <stop offset="100%" stopColor={livery.belly} />
            </linearGradient>
          </defs>

          {/* Deep parallax ground shadow */}
          <ellipse
            cx={68 - shiftX * 1.4}
            cy={52 - shiftY * 0.8}
            rx="44"
            ry="3.5"
            fill="rgba(0,0,0,0.48)"
          />

          {/* Far wing (parallax back layer) */}
          <g transform={`translate(${(-shiftX * 0.7).toFixed(2)}, ${(-shiftY * 0.6).toFixed(2)})`}>
            <path d="M64 25 L92 14 L98 15.5 L75 27 Z" fill="#64748B" />
          </g>

          {/* Vertical tail fin + fuselage (mid layer) */}
          <g>
            <path d="M18 28 L10 8 L20 8 L33 26 Z" fill={livery.tailPrimary} />
            <path d="M16 14 L22 14 L30 25 L23 26 Z" fill={livery.tailAccent} opacity="0.92" />
            <path
              d="M16 28 C16 24 25 22 44 22 L102 22 C116 22 125 26 126 29 C125 32 116 34 102 34 L25 33 C18 33 16 31 16 28 Z"
              fill={`url(#${gradId})`}
            />
            {livery.stripe && (
              <path
                d="M28 29.5 L112 29.5"
                stroke={livery.stripe}
                strokeWidth="1.4"
                strokeLinecap="round"
                opacity="0.85"
              />
            )}
            <path
              d="M40 26 L104 26"
              stroke="rgba(15,23,42,0.55)"
              strokeWidth="1.3"
              strokeDasharray="1.6 1.8"
            />
            <path d="M112 24 L120 26.2 L119 28.2 L111 27.2 Z" fill="#0F172A" />
          </g>

          {/* Near wing + engine pod (parallax foreground layer) */}
          <g transform={`translate(${(shiftX * 0.9).toFixed(2)}, ${(shiftY * 0.7).toFixed(2)})`}>
            <path d="M54 31 L86 45 L94 44 L70 30 Z" fill="#CBD5E1" />
            <path d="M89 44.5 L95 40.5 L96 42.5 L92 44.8 Z" fill={livery.tailPrimary} />
            <ellipse cx="75" cy="39" rx="7.5" ry="3.5" fill={livery.engine} />
            <ellipse cx="81.5" cy="39" rx="1.8" ry="3.1" fill="#0F172A" />
          </g>
        </svg>
      </div>
    </div>
  );
};
