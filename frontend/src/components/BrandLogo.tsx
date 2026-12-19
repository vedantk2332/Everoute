import React from 'react';
import { Zap } from 'lucide-react';

export const BrandLogo: React.FC = () => (
  <div className="flex items-center gap-2.5 select-none">
    <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-600 text-white shadow-sm">
      <Zap className="h-5 w-5 fill-white/25 stroke-[2.2]" />
    </div>
    <div className="leading-tight">
      <div className="text-[15px] font-bold tracking-tight text-slate-900">
        Everoute
      </div>
      <div className="text-[11px] font-medium text-slate-500">
        Sitabuldi, Nagpur · MH
      </div>
    </div>
  </div>
);
