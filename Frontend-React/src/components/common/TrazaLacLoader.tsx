import React from 'react';

interface TrazaLacLoaderProps {
  label?: string;
  sublabel?: string;
  size?: 'sm' | 'md' | 'lg';
  showBrand?: boolean;
  fullHeight?: boolean;
}

const SIZE_CFG = {
  sm: { ring: 58, icon: 38, radius: '11px', thickness: '3px' },
  md: { ring: 88, icon: 58, radius: '16px', thickness: '3.5px' },
  lg: { ring: 112, icon: 76, radius: '20px', thickness: '4px' },
} as const;

export const TrazaLacLoader: React.FC<TrazaLacLoaderProps> = ({
  label = 'Cargando información...',
  sublabel,
  size = 'md',
  showBrand = false,
  fullHeight = false,
}) => {
  const cfg = SIZE_CFG[size];

  return (
    <div
      role="status"
      aria-live="polite"
      className={`flex flex-col items-center justify-center text-center select-none px-4 ${
        fullHeight ? 'min-h-[55vh] py-10' : 'py-8'
      }`}
    >
      <div
        className="relative flex items-center justify-center mb-3.5"
        style={{ width: cfg.ring, height: cfg.ring }}
      >
        <div
          className="tz-loader-aura absolute -inset-2 rounded-full pointer-events-none"
          style={{
            background:
              'radial-gradient(circle, rgba(16,185,129,0.28) 0%, rgba(245,158,11,0.12) 48%, transparent 72%)',
          }}
        />
        <progress
          aria-label={label}
          className="tz-orbit-spinner absolute inset-0"
          style={
            {
              '--tz-size': `${cfg.ring}px`,
              '--tz-thickness': cfg.thickness,
            } as React.CSSProperties
          }
        />
        <img
          src="/icon-192.png"
          alt="TrazaLac"
          width={cfg.icon}
          height={cfg.icon}
          className="tz-loader-icon-pulse relative shadow-lg"
          style={{
            width: cfg.icon,
            height: cfg.icon,
            borderRadius: cfg.radius,
            boxShadow: '0 10px 26px rgba(16, 185, 129, 0.25)',
          }}
        />
      </div>

      {showBrand && (
        <div
          className="text-lg font-extrabold tracking-tight mb-0.5"
          style={{ color: 'var(--t-text, #0f172a)' }}
        >
          Traza<span className="tz-brand-lac">Lac</span>
        </div>
      )}

      <p
        className="text-xs font-bold uppercase tracking-wider m-0"
        style={{ color: 'var(--t-text, #334155)' }}
      >
        {label}
      </p>

      {sublabel && (
        <p
          className="text-xs mt-1 m-0 max-w-xs"
          style={{ color: 'var(--t-muted, #64748b)' }}
        >
          {sublabel}
        </p>
      )}

      <div
        className="w-32 h-[3px] rounded-full overflow-hidden mt-3 relative"
        style={{ background: 'rgba(148, 163, 184, 0.22)' }}
      >
        <div className="tz-shimmer-bar w-12 h-full rounded-full bg-gradient-to-r from-[#10b981] via-[#34d399] to-[#f59e0b]" />
      </div>
    </div>
  );
};

export default TrazaLacLoader;
