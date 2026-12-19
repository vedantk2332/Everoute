import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BatteryCharging,
  ChevronRight,
  Eye,
  Search,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import type {
  BackupPlanRecord,
  ChargingSlot,
  RiderRecord,
  SimVehicle,
  StationReliabilityItem,
} from '../../types';
import { SocBar } from '../SocGauge';

type FleetTab = 'vehicles' | 'drivers' | 'maintenance';
type StatusFilter = 'ALL' | 'On route' | 'Charging' | 'Needs attention' | 'Available';

function displayStatus(v: SimVehicle, hasSlot: boolean, hasFaultyPlan: boolean): {
  label: 'On route' | 'Charging' | 'Needs attention' | 'Available';
  pillClass: string;
  dotClass: string;
} {
  if (v.low_battery_warning || hasFaultyPlan || v.status === 'Maintenance') {
    return {
      label: 'Needs attention',
      pillClass: 'bg-[#fbeae7] text-[#a63a2e]',
      dotClass: 'bg-[#c0483a]',
    };
  }
  if (v.status === 'Charging' || (hasSlot && v.status !== 'On Delivery' && v.status !== 'Assigned')) {
    return {
      label: 'Charging',
      pillClass: 'bg-[#fbf2dc] text-[#946b18]',
      dotClass: 'bg-[#c5962c]',
    };
  }
  if (v.status === 'On Delivery' || v.status === 'Assigned') {
    return {
      label: 'On route',
      pillClass: 'bg-[#e9f4ec] text-[#286643]',
      dotClass: 'bg-[#2f7d52]',
    };
  }
  return {
    label: 'Available',
    pillClass: 'bg-[#e9f4ec] text-[#286643]',
    dotClass: 'bg-[#2f7d52]',
  };
}

function locationLabel(v: SimVehicle): string {
  const loc = v.current_location;
  if (loc?.label) return loc.label;
  if (loc?.name) return loc.name;
  if (loc?.address) return loc.address;
  if (v.destination?.label) return `En route · ${v.destination.label}`;
  return 'Sitabuldi Hub, Nagpur';
}

export const FleetStatusWorkspace: React.FC<{
  vehicles: SimVehicle[];
  riders?: RiderRecord[];
  chargingSchedules: ChargingSlot[];
  stations: StationReliabilityItem[];
  backupPlans: BackupPlanRecord[];
  busy: boolean;
  initialSearch?: string;
  onCharge: (code: string) => void;
  onDrain: (code: string) => void;
  onPreviewRider: (code: string) => void;
}> = ({
  vehicles,
  riders = [],
  chargingSchedules,
  stations,
  backupPlans,
  busy,
  initialSearch = '',
  onCharge,
  onDrain,
  onPreviewRider,
}) => {
  const [tab, setTab] = useState<FleetTab>('vehicles');
  const [query, setQuery] = useState(initialSearch);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [selectedCode, setSelectedCode] = useState<string | null>(null);

  const enriched = useMemo(() => {
    return vehicles.map((v) => {
      const rangeKm = Number(
        (
          ((v.current_battery_percent / 100) * v.battery_capacity_kwh) /
          Math.max(0.01, v.efficiency_kwh_per_km)
        ).toFixed(1)
      );
      const slot = chargingSchedules.find(
        (s) => s.vehicle_code === v.code && (s.status === 'Scheduled' || s.status === 'Charging')
      );
      const needsCharge = v.low_battery_warning || v.current_battery_percent < 35;
      const faultyPlan = backupPlans.find((p) => p.vehicle_code === v.code && p.status === 'PENDING_APPROVAL');
      const matchedStation = slot ? stations.find((st) => st.station_name === slot.station_name) : undefined;
      const statusMeta = displayStatus(v, Boolean(slot), Boolean(faultyPlan));
      return {
        v,
        rangeKm,
        slot,
        needsCharge,
        faultyPlan,
        matchedStation,
        statusMeta,
        location: locationLabel(v),
      };
    });
  }, [vehicles, chargingSchedules, stations, backupPlans]);

  const effectiveQuery = query.trim().toLowerCase();

  const filtered = useMemo(() => {
    return enriched.filter((row) => {
      if (statusFilter !== 'ALL' && row.statusMeta.label !== statusFilter) return false;
      if (!effectiveQuery) return true;
      return (
        row.v.code.toLowerCase().includes(effectiveQuery) ||
        row.v.model_name.toLowerCase().includes(effectiveQuery) ||
        row.v.rider_name.toLowerCase().includes(effectiveQuery) ||
        row.location.toLowerCase().includes(effectiveQuery)
      );
    });
  }, [enriched, statusFilter, effectiveQuery]);

  const maintenanceList = useMemo(() => {
    return [...enriched]
      .filter((r) => r.needsCharge || r.v.status === 'Maintenance' || Boolean(r.faultyPlan) || r.slot)
      .sort((a, b) => a.v.current_battery_percent - b.v.current_battery_percent);
  }, [enriched]);

  const driverRows = useMemo(() => {
    if (riders.length > 0) {
      return riders.map((r) => {
        const matchedEv = enriched.find((x) => x.v.code === r.assigned_vehicle_code);
        return {
          key: `rider-${r.user_id}`,
          name: r.name,
          availability: r.availability,
          vehicleCode: r.assigned_vehicle_code || 'Unassigned',
          battery: matchedEv?.v.current_battery_percent ?? null,
          statusMeta: matchedEv?.statusMeta ?? null,
          completedCount: r.completed_count,
          distanceKm: r.distance_km,
          reason: r.availability_reason,
        };
      });
    }
    return enriched.map((row) => ({
      key: `ev-driver-${row.v.code}`,
      name: row.v.rider_name,
      availability: row.v.rider_availability,
      vehicleCode: row.v.code,
      battery: row.v.current_battery_percent,
      statusMeta: row.statusMeta,
      completedCount: 0,
      distanceKm: row.v.distance_travelled_km,
      reason: row.v.rider_availability_reason,
    }));
  }, [riders, enriched]);

  const selected = enriched.find((x) => x.v.code === selectedCode) || null;

  return (
    <div className="space-y-5">
      {/* Page Title (matches Reference Screenshot 3) */}
      <div>
        <h2 className="text-[28px] font-bold tracking-tight text-[#16201b] leading-tight">
          Fleet management
        </h2>
        <p className="mt-1 text-sm text-[#637069]">
          Monitor your vehicles, driver assignments, and maintenance needs.
        </p>
      </div>

      {/* 3 Primary Tabs: Vehicles / Drivers / Maintenance */}
      <div className="inline-flex items-center gap-2">
        {(
          [
            { id: 'vehicles', label: 'Vehicles' },
            { id: 'drivers', label: 'Drivers' },
            { id: 'maintenance', label: 'Maintenance' },
          ] as { id: FleetTab; label: string }[]
        ).map((t) => {
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`rounded-xl px-4 py-2 text-xs font-semibold transition ${
                active
                  ? 'bg-[#14211b] text-white shadow-sm'
                  : 'border border-[#e5e7df] bg-white text-[#4f5d56] hover:bg-[#f2f4ee]'
              }`}
            >
              {t.label}
              {t.id === 'maintenance' && maintenanceList.length > 0 && (
                <span
                  className={`ml-1.5 rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${
                    active ? 'bg-white/20 text-white' : 'bg-[#fbf2dc] text-[#946b18]'
                  }`}
                >
                  {maintenanceList.length}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* ── VEHICLES TAB ── */}
      {tab === 'vehicles' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div
            className={`overflow-hidden rounded-2xl border border-[#e5e7df] bg-white ${
              selected ? 'lg:col-span-8' : 'lg:col-span-12'
            }`}
          >
            {/* Card Header with Search & Status Filter */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#eceee7] px-6 py-4">
              <div>
                <h3 className="text-base font-bold text-[#16201b]">Vehicles</h3>
                <p className="text-xs text-[#637069] tabular-nums">
                  {filtered.length} vehicle{filtered.length === 1 ? '' : 's'} in this view
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#7c8881]" />
                  <input
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Find vehicle or driver"
                    className="h-9 w-52 rounded-xl border border-[#e5e7df] bg-white pl-8 pr-3 text-xs text-[#16201b] placeholder:text-[#8d9891] focus:border-[#253730] focus:outline-none"
                  />
                </div>
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
                  className="h-9 rounded-xl border border-[#e5e7df] bg-white px-3 text-xs font-medium text-[#2c3832] focus:border-[#253730] focus:outline-none"
                >
                  <option value="ALL">All statuses</option>
                  <option value="On route">On route</option>
                  <option value="Charging">Charging</option>
                  <option value="Needs attention">Needs attention</option>
                  <option value="Available">Available</option>
                </select>
              </div>
            </div>

            {/* Clean Table Matching Screenshot 3 */}
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-[#eceee7] text-xs font-medium text-[#6e7a73]">
                  <tr>
                    <th className="px-6 py-3.5 font-medium">Vehicle</th>
                    <th className="px-4 py-3.5 font-medium">Driver</th>
                    <th className="px-4 py-3.5 font-medium">Status</th>
                    <th className="px-4 py-3.5 font-medium">Battery</th>
                    <th className="px-4 py-3.5 font-medium">Location</th>
                    <th className="w-10 px-4 py-3.5" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#eff1eb]">
                  {filtered.map(({ v, statusMeta, location }) => {
                    const isSel = selectedCode === v.code;
                    return (
                      <tr
                        key={v.code}
                        onClick={() => setSelectedCode(isSel ? null : v.code)}
                        className={`cursor-pointer transition ${
                          isSel ? 'bg-[#f3f5ee]' : 'hover:bg-[#f9faf6]'
                        }`}
                      >
                        <td className="px-6 py-4">
                          <div className="font-semibold text-[#16201b]">{v.code}</div>
                          <div className="text-xs text-[#6f7c75]">{v.model_name}</div>
                        </td>
                        <td className="px-4 py-4 text-[13px] text-[#2a3630]">{v.rider_name}</td>
                        <td className="px-4 py-4">
                          <span
                            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold ${statusMeta.pillClass}`}
                          >
                            <span className={`h-1.5 w-1.5 rounded-full ${statusMeta.dotClass}`} />
                            {statusMeta.label}
                          </span>
                        </td>
                        <td
                          className={`px-4 py-4 text-[13px] font-semibold tabular-nums ${
                            v.low_battery_warning ? 'text-[#a63a2e]' : 'text-[#16201b]'
                          }`}
                        >
                          {v.current_battery_percent.toFixed(0)}%
                        </td>
                        <td className="px-4 py-4 text-[13px] text-[#435149]">{location}</td>
                        <td className="px-4 py-4 text-right">
                          <ChevronRight className="ml-auto h-4 w-4 text-[#8c9690]" />
                        </td>
                      </tr>
                    );
                  })}
                  {filtered.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-6 py-12 text-center text-xs text-[#7a867f]">
                        No vehicles match your search or status filter.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Detail Side Drawer when a Row is Selected */}
          {selected && (
            <div className="rounded-2xl border border-[#e5e7df] bg-white p-5 space-y-4 lg:col-span-4 self-start">
              <div className="flex items-start justify-between gap-2 border-b border-[#eceee7] pb-3.5">
                <div className="flex items-center gap-3">
                  <span
                    className="flex h-10 w-10 items-center justify-center rounded-xl text-xs font-extrabold text-white"
                    style={{ backgroundColor: selected.v.route_color }}
                  >
                    {selected.v.code}
                  </span>
                  <div>
                    <h3 className="text-sm font-bold text-[#16201b]">{selected.v.model_name}</h3>
                    <p className="text-xs text-[#637069]">
                      {selected.v.rider_name} · {selected.v.rider_availability}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedCode(null)}
                  className="rounded-lg p-1 text-[#7b8780] hover:bg-[#f2f4ee]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[#637069]">Battery level</span>
                  <span
                    className={`font-bold tabular-nums ${
                      selected.v.low_battery_warning ? 'text-[#a63a2e]' : 'text-[#286643]'
                    }`}
                  >
                    {selected.v.current_battery_percent.toFixed(1)}% (~{selected.rangeKm} km)
                  </span>
                </div>
                <SocBar soc={selected.v.current_battery_percent} showThreshold />
              </div>

              <div className="grid grid-cols-2 gap-2.5 rounded-xl bg-[#f6f7f2] p-3.5 text-xs tabular-nums">
                <div>
                  <div className="text-[11px] text-[#707c75]">Status</div>
                  <div className="font-semibold text-[#16201b]">{selected.v.status}</div>
                </div>
                <div>
                  <div className="text-[11px] text-[#707c75]">Capacity</div>
                  <div className="font-semibold text-[#16201b]">{selected.v.battery_capacity_kwh} kWh</div>
                </div>
                <div>
                  <div className="text-[11px] text-[#707c75]">Efficiency</div>
                  <div className="font-semibold text-[#16201b]">{selected.v.efficiency_kwh_per_km} kWh/km</div>
                </div>
                <div>
                  <div className="text-[11px] text-[#707c75]">Payload</div>
                  <div className="font-semibold text-[#16201b]">{selected.v.max_payload_boxes} boxes</div>
                </div>
              </div>

              {selected.v.group_id && (
                <div className="rounded-xl border border-[#e5e7df] p-3.5 text-xs space-y-1">
                  <div className="font-semibold text-[#16201b]">Active Run: {selected.v.group_id}</div>
                  <div className="text-[#5e6b64]">
                    Progress {selected.v.progress_percent.toFixed(0)}% · {selected.v.remaining_distance_km} km left · ETA{' '}
                    {selected.v.eta_time || '—'}
                  </div>
                  {selected.v.assignment_reason && (
                    <p className="pt-1 text-[11px] text-[#6d7a73]">{selected.v.assignment_reason}</p>
                  )}
                </div>
              )}

              {selected.slot && (
                <div className="rounded-xl border border-[#ead9ab] bg-[#fbf7e9] p-3.5 text-xs text-[#6c5115] space-y-0.5">
                  <div className="flex items-center gap-1.5 font-semibold">
                    <BatteryCharging className="h-3.5 w-3.5" />
                    Scheduled Charge: {selected.slot.station_name}
                  </div>
                  <div>
                    Port {selected.slot.port_number} · {selected.slot.start_time}–{selected.slot.end_time} ·{' '}
                    {selected.slot.start_soc_percent}% → {selected.slot.target_soc_percent}%
                  </div>
                  {selected.matchedStation && (
                    <div className="font-medium">
                      Reliability: {selected.matchedStation.reliability_status.replace('_', ' ')}
                    </div>
                  )}
                </div>
              )}

              {selected.v.low_battery_warning && (
                <div className="rounded-xl border border-[#edc7c2] bg-[#fbeae7] px-3.5 py-2.5 text-xs font-medium text-[#8d3126]">
                  <AlertTriangle className="mr-1 inline h-3.5 w-3.5" />
                  {selected.v.low_battery_reason || 'Battery below 20% safety floor — dispatch blocked.'}
                </div>
              )}

              <div className="flex flex-wrap gap-2 border-t border-[#eceee7] pt-3.5">
                {selected.v.current_battery_percent < 75 ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onCharge(selected.v.code)}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#14211b] py-2.5 text-xs font-semibold text-white hover:bg-[#1f3229] disabled:opacity-50"
                  >
                    <Zap className="h-3.5 w-3.5 text-[#d8b35e]" /> Charge 80%
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onDrain(selected.v.code)}
                    className="flex-1 rounded-xl border border-[#e3d19d] bg-[#fbf2dc] py-2.5 text-xs font-semibold text-[#856013] hover:bg-[#f5e7c2] disabled:opacity-50"
                  >
                    Test Low SOC
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onPreviewRider(selected.v.code)}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#e5e7df] bg-white py-2.5 text-xs font-semibold text-[#2a3630] hover:bg-[#f6f7f2]"
                >
                  <Eye className="h-3.5 w-3.5" /> Rider View
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── DRIVERS TAB ── */}
      {tab === 'drivers' && (
        <div className="overflow-hidden rounded-2xl border border-[#e5e7df] bg-white">
          <div className="border-b border-[#eceee7] px-6 py-4">
            <h3 className="text-base font-bold text-[#16201b]">Drivers</h3>
            <p className="text-xs text-[#637069]">{driverRows.length} assigned riders in Nagpur fleet</p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[#eceee7] text-xs font-medium text-[#6e7a73]">
                <tr>
                  <th className="px-6 py-3.5 font-medium">Driver</th>
                  <th className="px-4 py-3.5 font-medium">Vehicle</th>
                  <th className="px-4 py-3.5 font-medium">Availability</th>
                  <th className="px-4 py-3.5 font-medium">Battery</th>
                  <th className="px-4 py-3.5 font-medium">Completed</th>
                  <th className="px-4 py-3.5 font-medium">Distance</th>
                  <th className="px-6 py-3.5 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eff1eb]">
                {driverRows.map((d) => {
                  const availOk = d.availability === 'Available';
                  return (
                    <tr key={d.key} className="hover:bg-[#f9faf6]">
                      <td className="px-6 py-4">
                        <div className="font-semibold text-[#16201b]">{d.name}</div>
                        {d.reason && <div className="text-xs text-[#6f7c75]">{d.reason}</div>}
                      </td>
                      <td className="px-4 py-4 text-[13px] font-medium text-[#2a3630]">{d.vehicleCode}</td>
                      <td className="px-4 py-4">
                        <span
                          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                            availOk ? 'bg-[#e9f4ec] text-[#286643]' : 'bg-[#fbf2dc] text-[#946b18]'
                          }`}
                        >
                          <span className={`h-1.5 w-1.5 rounded-full ${availOk ? 'bg-[#2f7d52]' : 'bg-[#c5962c]'}`} />
                          {d.availability}
                        </span>
                      </td>
                      <td className="px-4 py-4 text-[13px] font-semibold tabular-nums text-[#16201b]">
                        {d.battery !== null ? `${d.battery.toFixed(0)}%` : '—'}
                      </td>
                      <td className="px-4 py-4 text-[13px] tabular-nums text-[#435149]">{d.completedCount}</td>
                      <td className="px-4 py-4 text-[13px] tabular-nums text-[#435149]">
                        {d.distanceKm.toFixed(1)} km
                      </td>
                      <td className="px-6 py-4 text-right">
                        {d.vehicleCode !== 'Unassigned' && (
                          <button
                            type="button"
                            onClick={() => onPreviewRider(d.vehicleCode)}
                            className="inline-flex items-center gap-1 rounded-xl border border-[#e5e7df] bg-white px-3 py-1.5 text-xs font-semibold text-[#2a3630] hover:bg-[#f2f4ee]"
                          >
                            <Eye className="h-3.5 w-3.5" /> Rider View
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── MAINTENANCE TAB ── */}
      {tab === 'maintenance' && (
        <div className="overflow-hidden rounded-2xl border border-[#e5e7df] bg-white">
          <div className="border-b border-[#eceee7] px-6 py-4">
            <h3 className="text-base font-bold text-[#16201b]">Maintenance &amp; Charging Queue</h3>
            <p className="text-xs text-[#637069]">
              Vehicles below 35% battery, flagged for alerts, or queued for scheduled charging.
            </p>
          </div>
          {maintenanceList.length === 0 ? (
            <div className="px-6 py-12 text-center text-sm text-[#637069]">
              <Wrench className="mx-auto mb-2 h-5 w-5 text-[#2f7d52]" />
              All vehicles are above the 35% battery reserve with no pending maintenance flags.
            </div>
          ) : (
            <div className="divide-y divide-[#eff1eb]">
              {maintenanceList.map(({ v, slot, faultyPlan, statusMeta }) => (
                <div
                  key={v.code}
                  className="flex flex-wrap items-center justify-between gap-4 px-6 py-4 hover:bg-[#f9faf6]"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2.5">
                      <span className="font-semibold text-[#16201b]">{v.code}</span>
                      <span className="text-xs text-[#6f7c75]">{v.model_name}</span>
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${statusMeta.pillClass}`}
                      >
                        <span className={`h-1.5 w-1.5 rounded-full ${statusMeta.dotClass}`} />
                        {statusMeta.label}
                      </span>
                    </div>
                    <p className="text-xs text-[#5d6a63]">
                      {v.low_battery_warning
                        ? v.low_battery_reason || 'Below 20% safety threshold — charge immediately before dispatch.'
                        : faultyPlan
                        ? `Station reroute pending: ${faultyPlan.original_station_code} → ${faultyPlan.alternative_station_code || 'alternate'}`
                        : slot
                        ? `Scheduled at ${slot.station_name} · Port ${slot.port_number} (${slot.start_time}–${slot.end_time})`
                        : 'Battery below 35% — routine top-up recommended (capped at 80%).'}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span
                      className={`text-sm font-bold tabular-nums ${
                        v.low_battery_warning ? 'text-[#a63a2e]' : 'text-[#16201b]'
                      }`}
                    >
                      {v.current_battery_percent.toFixed(0)}%
                    </span>
                    <button
                      type="button"
                      disabled={busy || v.current_battery_percent >= 80}
                      onClick={() => onCharge(v.code)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#d8b35e] px-3.5 py-2 text-xs font-semibold text-[#111d18] hover:bg-[#c9a24b] disabled:opacity-50"
                    >
                      <Zap className="h-3.5 w-3.5" /> Charge to 80%
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
