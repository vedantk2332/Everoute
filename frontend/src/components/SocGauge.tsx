import React from 'react';

export const SocBar: React.FC<{ soc: number; showThreshold?: boolean }> = ({
  soc,
  showThreshold = false,
}) => {
  const clamped = Math.max(0, Math.min(100, soc));
  const fill = clamped <= 20 ? 'bg-rose-600' : clamped < 35 ? 'bg-amber-500' : 'bg-emerald-500';

  return (
    <div className="w-full">
      <div className="relative h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
        {/* 20% Low-battery threshold marker */}
        <div
          className="absolute inset-y-0 z-10 w-0.5 bg-rose-400/80"
          style={{ left: '20%' }}
          title="20% low-battery safety threshold"
        />
        <div
          className={`h-full rounded-full transition-all duration-500 ${fill}`}
          style={{ width: `${clamped}%` }}
        />
      </div>
      {showThreshold && (
        <div className="mt-1 flex justify-between text-[10px] font-medium text-slate-400 tabular-nums">
          <span>0%</span>
          <span className="text-rose-600">20% threshold</span>
          <span className="text-emerald-700">80% cap</span>
          <span>100%</span>
        </div>
      )}
    </div>
  );
};

export const SocRing: React.FC<{ soc: number; size?: number; label?: string }> = ({
  soc,
  size = 136,
  label = 'Battery',
}) => {
  const clamped = Math.max(0, Math.min(100, soc));
  const stroke = 11;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (clamped / 100) * circumference;
  const color = clamped <= 20 ? '#dc2626' : clamped < 35 ? '#d97706' : '#16a34a';

  return (
    <div className="relative flex shrink-0 items-center justify-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="#e2e8f0" strokeWidth={stroke} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          className="transition-all duration-500 ease-out"
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
        <span className="text-3xl font-bold tracking-tight text-slate-900 tabular-nums">
          {clamped.toFixed(0)}%
        </span>
        <span className="text-[11px] font-medium text-slate-500">{label}</span>
      </div>
    </div>
  );
};
