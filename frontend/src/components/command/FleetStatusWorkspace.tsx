import React, { useMemo, useState } from 'react';
import { AlertTriangle, BatteryCharging, Eye, X, Zap } from 'lucide-react';
import type { BackupPlanRecord, ChargingSlot, SimVehicle, StationReliabilityItem } from '../../types';
import { SocBar } from '../SocGauge';
import { StatusBadge } from '../StatusBadge';

type FleetFilter = 'ALL' | 'Available' | 'Assigned' | 'On Delivery' | 'Charging' | 'Low Battery' | 'Maintenance';

export const FleetStatusWorkspace: React.FC<{
  vehicles: SimVehicle[];
  chargingSchedules: ChargingSlot[];
  stations: StationReliabilityItem[];
  backupPlans: BackupPlanRecord[];
  busy: boolean;
  onCharge: (code: string) => void;
  onDrain: (code: string) => void;
  onPreviewRider: (code: string) => void;
}> = ({ vehicles, chargingSchedules, stations, backupPlans, busy, onCharge, onDrain, onPreviewRider }) => {
  const [filter, setFilter] = useState<FleetFilter>('ALL');
  const [selectedCode, setSelectedCode] = useState<string | null>(null);

  const enriched = useMemo(() => {
    return vehicles.map((v) => {
      const rangeKm = Number(
        (((v.current_battery_percent / 100) * v.battery_capacity_kwh) / Math.max(0.01, v.efficiency_kwh_per_km)).toFixed(1)
      );
      const slot = chargingSchedules.find(
        (s) => s.vehicle_code === v.code && (s.status === 'Scheduled' || s.status === 'Charging')
      );
      const needsCharge = v.low_battery_warning || v.current_battery_percent < 35;
      const faultyPlan = backupPlans.find((p) => p.vehicle_code === v.code && p.status === 'PENDING_APPROVAL');
      const matchedStation = slot ? stations.find((st) => st.station_name === slot.station_name) : undefined;
      return { v, rangeKm, slot, needsCharge, faultyPlan, matchedStation };
    });
  }, [vehicles, chargingSchedules, stations, backupPlans]);

  const filtered = useMemo(() => {
    return enriched.filter(({ v, slot }) => {
      if (filter === 'ALL') return true;
      if (filter === 'Low Battery') return v.low_battery_warning;
      if (filter === 'Charging') return v.status === 'Charging' || Boolean(slot);
      if (filter === 'Maintenance') return v.status === 'Maintenance';
      return v.status === filter;
    });
  }, [enriched, filter]);

  const selected = enriched.find((x) => x.v.code === selectedCode) || null;

  const filters: FleetFilter[] = ['ALL', 'Available', 'Assigned', 'On Delivery', 'Charging', 'Low Battery', 'Maintenance'];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {filters.map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setFilter(f)}
              className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition ${
                filter === f
                  ? 'border-slate-900 bg-slate-900 text-white'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              {f === 'ALL' ? `All EVs (${vehicles.length})` : f}
            </button>
          ))}
        </div>
        <span className="text-[11px] text-slate-500">Click any row to open detailed vehicle panel</span>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className={`overflow-hidden rounded-xl border border-slate-200 bg-white ${selected ? 'lg:col-span-8' : 'lg:col-span-12'}`}>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-100 bg-slate-50 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-4 py-3">EV / Model</th>
                  <th className="px-4 py-3">Rider</th>
                  <th className="px-4 py-3 text-right">Battery</th>
                  <th className="px-4 py-3 text-right">Est. Range</th>
                  <th className="px-4 py-3">Order / Route</th>
                  <th className="px-4 py-3">Charging Req.</th>
                  <th className="px-4 py-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map(({ v, rangeKm, slot, needsCharge, faultyPlan }) => {
                  const isSel = selectedCode === v.code;
                  const needsAttn = v.low_battery_warning || Boolean(faultyPlan);
                  return (
                    <tr
                      key={v.code}
                      onClick={() => setSelectedCode(isSel ? null : v.code)}
                      className={`cursor-pointer transition ${
                        isSel
                          ? 'bg-cyan-50/70'
                          : needsAttn
                          ? 'bg-rose-50/40 hover:bg-rose-50/70'
                          : 'hover:bg-slate-50'
                      }`}
                    >
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <span
                            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[10px] font-extrabold text-white"
                            style={{ backgroundColor: v.route_color }}
                          >
                            {v.code}
                          </span>
                          <div>
                            <div className="font-bold text-slate-900">{v.model_name}</div>
                            <div className="text-[10px] text-slate-400">Max {v.max_payload_boxes} boxes</div>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-800">{v.rider_name}</div>
                        <div className="text-[10px] text-slate-500">{v.rider_availability}</div>
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        <div className={`font-bold ${v.low_battery_warning ? 'text-rose-600' : 'text-slate-900'}`}>
                          {v.current_battery_percent.toFixed(1)}%
                        </div>
                        <div className="ml-auto mt-1 h-1 w-14 overflow-hidden rounded-full bg-slate-100">
                          <div
                            className={`h-full rounded-full ${v.low_battery_warning ? 'bg-rose-500' : v.current_battery_percent < 45 ? 'bg-amber-500' : 'bg-emerald-500'}`}
                            style={{ width: `${Math.max(4, Math.min(100, v.current_battery_percent))}%` }}
                          />
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums font-medium text-slate-700">~{rangeKm} km</td>
                      <td className="px-4 py-3">
                        {v.group_id ? (
                          <div>
                            <span className="font-semibold text-slate-800">{v.group_id}</span>
                            <span className="ml-1 text-[10px] text-slate-500 tabular-nums">({v.progress_percent.toFixed(0)}%)</span>
                          </div>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {v.low_battery_warning ? (
                          <span className="inline-flex items-center gap-1 rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-bold text-rose-700">
                            <AlertTriangle className="h-3 w-3" /> Immediate
                          </span>
                        ) : needsCharge ? (
                          <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">Soon</span>
                        ) : slot ? (
                          <span className="text-[10.5px] font-medium text-cyan-700">{slot.station_name}</span>
                        ) : (
                          <span className="text-[10.5px] text-emerald-700 font-medium">Not required</span>
                        )}
                      </td>
                      <td className="px-4 py-3"><StatusBadge status={v.status} /></td>
                    </tr>
                  );
                })}
                {filtered.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-xs text-slate-400">
                      No EVs match this status filter.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Detailed Vehicle Side Panel */}
        {selected && (
          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4 lg:col-span-4">
            <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                <span
                  className="flex h-9 w-9 items-center justify-center rounded-xl text-xs font-extrabold text-white"
                  style={{ backgroundColor: selected.v.route_color }}
                >
                  {selected.v.code}
                </span>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">{selected.v.model_name}</h3>
                  <p className="text-[11px] text-slate-500">{selected.v.rider_name} · {selected.v.rider_availability}</p>
                </div>
              </div>
              <button type="button" onClick={() => setSelectedCode(null)} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-500">Battery SOC</span>
                <span className={`font-bold tabular-nums ${selected.v.low_battery_warning ? 'text-rose-600' : 'text-emerald-700'}`}>
                  {selected.v.current_battery_percent.toFixed(1)}% (~{selected.rangeKm} km)
                </span>
              </div>
              <SocBar soc={selected.v.current_battery_percent} showThreshold />
            </div>

            <div className="grid grid-cols-2 gap-2 rounded-lg bg-slate-50 p-3 text-[11px] tabular-nums">
              <div><div className="text-slate-400">Status</div><div className="font-bold text-slate-900">{selected.v.status}</div></div>
              <div><div className="text-slate-400">Capacity</div><div className="font-bold text-slate-900">{selected.v.battery_capacity_kwh} kWh</div></div>
              <div><div className="text-slate-400">Efficiency</div><div className="font-bold text-slate-900">{selected.v.efficiency_kwh_per_km} kWh/km</div></div>
              <div><div className="text-slate-400">Payload</div><div className="font-bold text-slate-900">{selected.v.max_payload_boxes} boxes</div></div>
            </div>

            {selected.v.group_id && (
              <div className="rounded-lg border border-slate-200 p-3 text-xs space-y-1">
                <div className="font-bold text-slate-800">Active Assignment: {selected.v.group_id}</div>
                <div className="text-[11px] text-slate-600">
                  Progress {selected.v.progress_percent.toFixed(0)}% · {selected.v.remaining_distance_km} km left · ETA {selected.v.eta_time || '—'}
                </div>
                {selected.v.assignment_reason && (
                  <p className="pt-1 text-[10.5px] text-slate-500">{selected.v.assignment_reason}</p>
                )}
              </div>
            )}

            {selected.slot && (
              <div className="rounded-lg border border-cyan-200 bg-cyan-50/60 p-3 text-[11px] text-cyan-900 space-y-0.5">
                <div className="flex items-center gap-1.5 font-bold">
                  <BatteryCharging className="h-3.5 w-3.5 text-cyan-700" />
                  Scheduled Charge: {selected.slot.station_name}
                </div>
                <div>Port {selected.slot.port_number} · {selected.slot.start_time}–{selected.slot.end_time} · {selected.slot.start_soc_percent}% → {selected.slot.target_soc_percent}%</div>
                {selected.matchedStation && (
                  <div className="font-semibold">Reliability: {selected.matchedStation.reliability_status.replace('_', ' ')}</div>
                )}
              </div>
            )}

            {selected.v.low_battery_warning && (
              <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] font-medium text-rose-800">
                <AlertTriangle className="mr-1 inline h-3.5 w-3.5" />
                {selected.v.low_battery_reason || 'Battery below 20% safety threshold — dispatch blocked.'}
              </div>
            )}

            <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-3">
              {selected.v.current_battery_percent < 75 ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onCharge(selected.v.code)}
                  className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg bg-emerald-600 py-2 text-[11px] font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  <Zap className="h-3 w-3" /> Charge 80%
                </button>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onDrain(selected.v.code)}
                  className="flex-1 rounded-lg border border-amber-300 bg-amber-50 py-2 text-[11px] font-bold text-amber-800 hover:bg-amber-100 disabled:opacity-50"
                >
                  Test Low SOC
                </button>
              )}
              <button
                type="button"
                onClick={() => onPreviewRider(selected.v.code)}
                className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white py-2 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
              >
                <Eye className="h-3 w-3" /> Rider View
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
