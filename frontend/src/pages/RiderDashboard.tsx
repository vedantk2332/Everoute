import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  BatteryCharging,
  Check,
  LogOut,
  MapPin,
  Radio,
  X,
  Zap,
} from 'lucide-react';
import { api } from '../api';
import { BrandLogo } from '../components/BrandLogo';
import { NotificationFeed } from '../components/NotificationFeed';
import { RiderCustomerOrdersPanel } from '../components/RiderCustomerOrdersPanel';
import { RiderMap } from '../components/RiderMap';
import { SocBar, SocRing } from '../components/SocGauge';
import { StatusBadge } from '../components/StatusBadge';
import { useAuth } from '../context/AuthContext';
import { useRealtime, type RealtimeMessage } from '../hooks/useRealtime';
import type { RiderViewData } from '../types';

export const RiderDashboard: React.FC<{
  previewVehicleCode?: string;
  onBackToManager?: () => void;
}> = ({ previewVehicleCode, onBackToManager }) => {
  const { logout } = useAuth();
  const [data, setData] = useState<RiderViewData | null>(null);
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState<{ text: string; tone: 'ok' | 'err' } | null>(null);
  const [declineOpen, setDeclineOpen] = useState(false);
  const [declineReason, setDeclineReason] = useState('Emergency');
  const [issueOpen, setIssueOpen] = useState(false);
  const [issueType, setIssueType] = useState('Traffic delay');
  const [issueNote, setIssueNote] = useState('');

  const show = (text: string, tone: 'ok' | 'err' = 'ok') => {
    setBanner({ text, tone });
    window.setTimeout(() => setBanner(null), 4800);
  };

  const refresh = useCallback(async () => {
    try {
      setData(await api.riderMe(previewVehicleCode));
    } catch (err) {
      show(err instanceof Error ? err.message : 'Unable to sync rider view', 'err');
    }
  }, [previewVehicleCode]);

  useEffect(() => {
    refresh();
    const id = window.setInterval(refresh, 4500);
    return () => window.clearInterval(id);
  }, [refresh]);

  const handleRiderWs = useCallback(
    (msg: RealtimeMessage) => {
      if (msg.event === 'ecosystem_update' || msg.event === 'notification') {
        refresh();
      } else if (msg.event === 'rider_location') {
        const d = msg.data;
        setData((prev) => {
          if (!prev || (d.vehicle_code && prev.vehicle.code !== d.vehicle_code)) return prev;
          return {
            ...prev,
            vehicle: {
              ...prev.vehicle,
              progress_percent: d.progress_percent ?? prev.vehicle.progress_percent,
              remaining_distance_km: d.remaining_distance_km ?? prev.vehicle.remaining_distance_km,
              current_battery_percent: typeof d.battery_percent === 'number' ? d.battery_percent : prev.vehicle.current_battery_percent,
              current_location: {
                ...prev.vehicle.current_location,
                lat: d.lat ?? prev.vehicle.current_location.lat,
                lng: d.lng ?? prev.vehicle.current_location.lng,
              },
            },
          };
        });
      }
    },
    [refresh]
  );

  useRealtime(handleRiderWs, true);

  const act = async (fn: () => Promise<{ message?: string; rider?: RiderViewData }>) => {
    setBusy(true);
    try {
      const res = await fn();
      if (res.rider) setData(res.rider);
      else await refresh();
      if (res.message) show(res.message, 'ok');
    } catch (err) {
      show(err instanceof Error ? err.message : 'Action failed', 'err');
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  if (!data) {
    return <div className="flex min-h-screen items-center justify-center bg-[#f7f8f6] text-sm text-slate-500">Loading Rider App…</div>;
  }

  const { vehicle, rider, active_group, group_orders, is_preview } = data;

  return (
    <div className="min-h-screen bg-[#f7f8f6] pb-16">
      <header className="sticky top-0 z-30 border-b border-[#e6e9e4] bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-2 px-4 py-3">
          <div className="flex items-center gap-2.5">
            {onBackToManager ? (
              <button onClick={onBackToManager} className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50">
                <ArrowLeft className="h-3.5 w-3.5" /> Back to Manager
              </button>
            ) : (
              <BrandLogo />
            )}
            <span className="hidden items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800 sm:inline-flex">
              <Radio className="h-3 w-3" /> Simulated Tracking
            </span>
          </div>

          <div className="flex items-center gap-2">
            <div className="hidden text-right sm:block">
              <div className="text-xs font-semibold text-slate-900 leading-tight">{rider.name}</div>
              <div className="text-[10px] text-slate-500">{vehicle.code} · {vehicle.model_name}</div>
            </div>
            {!onBackToManager && (
              <button onClick={logout} className="inline-flex h-8 items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-600 hover:text-rose-600">
                <LogOut className="h-3.5 w-3.5" /> Sign out
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-4xl space-y-5 px-4 pt-5">
        {banner && (
          <div className={`fixed bottom-5 right-5 z-50 max-w-sm rounded-2xl border px-4 py-3 text-xs font-semibold shadow-xl ${banner.tone === 'ok' ? 'border-emerald-200 bg-white text-emerald-800' : 'border-rose-300 bg-rose-50 text-rose-800'}`}>
            {banner.text}
          </div>
        )}

        {is_preview && (
          <div className="rounded-xl bg-sky-50 border border-sky-200 px-4 py-2 text-xs font-medium text-sky-900">
            Manager Read-Only Preview for <strong>{rider.name} ({vehicle.code})</strong>. Sign in as this rider to execute Accept, Decline, Start Delivery, or Complete Delivery.
          </div>
        )}

        {/* Rider Availability Control */}
        <section className="calm-card flex flex-wrap items-center justify-between gap-3 p-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl text-xs font-extrabold text-white" style={{ backgroundColor: vehicle.route_color }}>{vehicle.code}</span>
            <div>
              <div className="text-sm font-bold text-slate-900">{rider.name}</div>
              <div className="flex items-center gap-2 text-xs text-slate-500">
                Availability: <StatusBadge status={rider.availability} />
              </div>
            </div>
          </div>
          {!is_preview && (
            <select
              value={rider.availability}
              disabled={busy}
              onChange={(e) => act(() => api.setAvailability(e.target.value))}
              className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700"
            >
              {data.enums.rider_availability.map((st) => <option key={st}>{st}</option>)}
            </select>
          )}
        </section>

        {/* Connected Real-Time Customer Orders & Simulation Controls */}
        <RiderCustomerOrdersPanel isPreview={is_preview} onNotify={show} />

        {/* Low Battery Alert */}
        {vehicle.low_battery_warning && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-300 bg-rose-50 px-4 py-3 text-xs text-rose-900">
            <div className="flex items-center gap-2"><AlertTriangle className="h-4 w-4 text-rose-600" /><span>{vehicle.low_battery_reason}</span></div>
            <button disabled={busy} onClick={() => act(() => api.chargeEv(vehicle.code))} className="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white">
              <Zap className="h-3.5 w-3.5" /> Charge to 80%
            </button>
          </div>
        )}

        {/* Order Invitation (Accept / Decline with Reason) */}
        {data.invitation_pending && active_group && (
          <section className="calm-card border-2 border-amber-300 bg-amber-50/40 p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">Order Invitation · {active_group.group_id}</h2>
              <StatusBadge status="Awaiting Rider Acceptance" />
            </div>
            <p className="text-xs text-slate-700">
              {active_group.order_ids.length} order(s) · {active_group.zones.join(' → ')} · {active_group.total_distance_km} km · {active_group.total_boxes} boxes · Battery {vehicle.current_battery_percent.toFixed(0)}%
            </p>
            <div className="space-y-1 text-xs text-slate-600">
              {group_orders.map((o, idx) => (
                <div key={o.delivery_id} className="rounded-lg bg-white/80 px-3 py-1.5">
                  <strong>Stop {idx + 1}:</strong> #{o.delivery_id} · {o.address} · <em>{o.instructions}</em>
                </div>
              ))}
            </div>
            {!is_preview && (
              <>
                <div className="flex flex-wrap gap-2 pt-1">
                  <button disabled={busy} onClick={() => act(() => api.riderAccept(active_group.group_id))} className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 py-2.5 text-xs font-bold text-white hover:bg-emerald-700">
                    <Check className="h-4 w-4" /> Accept Order
                  </button>
                  <button disabled={busy} onClick={() => setDeclineOpen((v) => !v)} className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl border border-rose-300 bg-white py-2.5 text-xs font-bold text-rose-700 hover:bg-rose-50">
                    <X className="h-4 w-4" /> Decline Order
                  </button>
                </div>
                {declineOpen && (
                  <div className="flex flex-wrap items-center gap-2 rounded-xl bg-white p-3 border border-rose-200">
                    <select value={declineReason} onChange={(e) => setDeclineReason(e.target.value)} className="flex-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs">
                      {data.enums.decline_reasons.map((r) => <option key={r}>{r}</option>)}
                    </select>
                    <button disabled={busy} onClick={() => { setDeclineOpen(false); act(() => api.riderDecline(active_group.group_id, declineReason)); }} className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white">
                      Confirm Decline
                    </button>
                  </div>
                )}
              </>
            )}
          </section>
        )}

        {/* Dedicated Rider Map */}
        <RiderMap depot={data.depot} vehicle={vehicle} />

        {/* Active Journey Execution Controls (RIDER-ONLY Start / Arrive / Complete — NO Return to Hub!) */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
          <section className="calm-card p-5 md:col-span-7 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900">
                {active_group ? `${active_group.group_id} · ${active_group.zones.join(' → ')}` : 'No active delivery'}
              </h2>
              <StatusBadge status={vehicle.status} />
            </div>

            {active_group ? (
              <>
                <div className="grid grid-cols-3 gap-2 rounded-xl bg-slate-50 p-3 text-center text-xs tabular-nums">
                  <div><div className="text-[10px] text-slate-400">Progress</div><div className="text-lg font-bold">{vehicle.progress_percent.toFixed(0)}%</div></div>
                  <div><div className="text-[10px] text-slate-400">Travelled</div><div className="text-lg font-bold">{vehicle.distance_travelled_km} km</div></div>
                  <div><div className="text-[10px] text-slate-400">Remaining</div><div className="text-lg font-bold">{vehicle.remaining_distance_km} km</div></div>
                </div>
                <div className="space-y-1 text-xs text-slate-600">
                  {group_orders.map((o, i) => (
                    <div key={o.delivery_id} className="flex items-center gap-1.5">
                      <MapPin className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                      <span><strong>Stop {i + 1}:</strong> #{o.delivery_id} {o.customer_zone} ({o.box_count} boxes) — <StatusBadge status={o.lifecycle} /></span>
                    </div>
                  ))}
                </div>

                {!is_preview && (
                  <div className="flex flex-wrap gap-2 pt-2">
                    {data.accepted && vehicle.status === 'Assigned' && (
                      <button disabled={busy} onClick={() => act(() => api.riderStartDelivery())} className="flex-1 rounded-xl bg-blue-600 py-2.5 text-xs font-bold text-white hover:bg-blue-700">
                        Start Delivery
                      </button>
                    )}
                    {vehicle.status === 'On Delivery' && !data.arrived && (
                      <button disabled={busy} onClick={() => act(() => api.riderConfirmArrival())} className="flex-1 rounded-xl bg-indigo-600 py-2.5 text-xs font-bold text-white hover:bg-indigo-700">
                        Confirm Arrival
                      </button>
                    )}
                    {(data.arrived || vehicle.status === 'On Delivery') && (
                      <button disabled={busy} onClick={() => act(() => api.riderCompleteDelivery())} className="flex-1 rounded-xl bg-emerald-600 py-2.5 text-xs font-bold text-white hover:bg-emerald-700">
                        Complete Delivery
                      </button>
                    )}
                  </div>
                )}
              </>
            ) : (
              <p className="text-xs text-slate-500">You will see your next offered order here as soon as Everoute dispatches one.</p>
            )}

            {!is_preview && (
              <div className="border-t border-slate-100 pt-3">
                <button onClick={() => setIssueOpen((v) => !v)} className="text-xs font-semibold text-rose-600 hover:underline">
                  {issueOpen ? 'Hide issue form' : 'Report an operational issue'}
                </button>
                {issueOpen && (
                  <div className="mt-2 space-y-2 rounded-xl bg-rose-50/70 p-3">
                    <select value={issueType} onChange={(e) => setIssueType(e.target.value)} className="w-full rounded-lg border border-rose-200 bg-white px-2.5 py-1.5 text-xs">
                      {data.enums.issue_types.map((t) => <option key={t}>{t}</option>)}
                    </select>
                    <input value={issueNote} onChange={(e) => setIssueNote(e.target.value)} placeholder="Short note for manager..." className="w-full rounded-lg border border-rose-200 bg-white px-2.5 py-1.5 text-xs" />
                    <button disabled={busy} onClick={() => { setIssueOpen(false); act(() => api.riderReportIssue(issueType, issueNote)); setIssueNote(''); }} className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white">
                      Submit Issue Report
                    </button>
                  </div>
                )}
              </div>
            )}
          </section>

          <section className="calm-card p-5 md:col-span-5 flex flex-col justify-between gap-3">
            <div className="flex items-center gap-3">
              <SocRing soc={vehicle.current_battery_percent} size={108} label={vehicle.code} />
              <div className="space-y-1 text-xs">
                <div className="font-bold text-slate-900">Completed: {rider.completed_count}</div>
                <div className="text-slate-500">Accepted: {rider.accepted_count} · Declined: {rider.declined_count}</div>
                <div className="text-slate-500">Distance: {rider.distance_km} km</div>
                <div className="text-amber-700">Used: -{vehicle.estimated_consumed_pct.toFixed(1)}% ({vehicle.estimated_consumed_kwh.toFixed(2)} kWh)</div>
              </div>
            </div>
            <SocBar soc={vehicle.current_battery_percent} showThreshold />
            {data.charging_slot && (
              <div className="rounded-xl bg-slate-50 p-2.5 text-xs text-slate-600">
                <BatteryCharging className="mr-1 inline h-3.5 w-3.5 text-emerald-600" />
                <strong>{data.charging_slot.station_name}</strong> · Port {data.charging_slot.port_number} ({data.charging_slot.start_time}–{data.charging_slot.end_time}, 80% cap)
              </div>
            )}
          </section>
        </div>

        <NotificationFeed events={data.delivery_updates} title="Delivery Updates" maxHeightClass="max-h-[260px]" />
      </main>
    </div>
  );
};
