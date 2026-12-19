import React from 'react';
import { AlertTriangle, BatteryCharging } from 'lucide-react';
import type { BatteryModelMeta, SimVehicle } from '../types';

export const BatteryPanel: React.FC<{
  vehicles: SimVehicle[];
  model: BatteryModelMeta;
}> = ({ vehicles, model }) => (
  <div className="calm-card overflow-hidden">
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-5 py-3.5">
      <div className="flex items-center gap-2">
        <BatteryCharging className="h-4 w-4 text-emerald-600" />
        <div>
          <h3 className="text-sm font-bold text-slate-900">Battery Intelligence Model</h3>
          <p className="text-[11px] text-slate-500">
            {model.formula} · Low threshold: <strong className="text-rose-600">{model.low_battery_threshold_pct}%</strong>
          </p>
        </div>
      </div>
      <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800 ring-1 ring-amber-200">
        Simulated Model
      </span>
    </div>

    <div className="overflow-x-auto">
      <table className="w-full text-left text-xs">
        <thead className="bg-slate-50 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
          <tr>
            <th className="px-4 py-2.5">EV</th>
            <th className="px-4 py-2.5 text-right">Initial</th>
            <th className="px-4 py-2.5 text-right">Distance</th>
            <th className="px-4 py-2.5 text-right">Rate (%/km)</th>
            <th className="px-4 py-2.5 text-right">Used</th>
            <th className="px-4 py-2.5 text-right">Remaining</th>
            <th className="px-4 py-2.5">Safety Status</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {vehicles.map((v) => (
            <tr key={v.code} className={v.low_battery_warning ? 'bg-rose-50/50' : ''}>
              <td className="px-4 py-2.5">
                <span className="inline-flex items-center gap-1.5 font-bold text-slate-900">
                  <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: v.route_color }} />
                  {v.code}
                </span>
                <span className="ml-1.5 text-slate-400">{v.model_name}</span>
              </td>
              <td className="px-4 py-2.5 text-right text-slate-600 tabular-nums">
                {v.initial_battery_percent.toFixed(1)}%
              </td>
              <td className="px-4 py-2.5 text-right text-slate-600 tabular-nums">
                {v.distance_travelled_km.toFixed(2)} km
              </td>
              <td className="px-4 py-2.5 text-right text-slate-500 tabular-nums">
                {v.consumption_pct_per_km.toFixed(2)}%
              </td>
              <td className="px-4 py-2.5 text-right font-medium text-amber-700 tabular-nums">
                -{v.estimated_consumed_pct.toFixed(1)}% ({v.estimated_consumed_kwh.toFixed(2)} kWh)
              </td>
              <td
                className={`px-4 py-2.5 text-right font-bold tabular-nums ${
                  v.low_battery_warning ? 'text-rose-600' : 'text-emerald-700'
                }`}
              >
                {v.current_battery_percent.toFixed(1)}%
              </td>
              <td className="px-4 py-2.5">
                {v.low_battery_warning ? (
                  <span className="inline-flex items-center gap-1 font-semibold text-rose-600">
                    <AlertTriangle className="h-3.5 w-3.5" /> Below 20%
                  </span>
                ) : (
                  <span className="font-medium text-emerald-700">Safe</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  </div>
);
