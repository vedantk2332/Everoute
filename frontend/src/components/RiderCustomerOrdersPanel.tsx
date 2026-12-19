import React, { useCallback, useEffect, useState } from 'react';
import { Bell, Check, Navigation, Pause, Play, Power, StepForward, X } from 'lucide-react';
import { api } from '../api';
import { useRealtime, type RealtimeMessage } from '../hooks/useRealtime';
import type { AppNotification, RiderCustomerRequestsData } from '../types';
import { CustomerTrackingMap } from './CustomerTrackingMap';

export const RiderCustomerOrdersPanel: React.FC<{
  isPreview?: boolean;
  onNotify?: (msg: string, tone: 'ok' | 'err') => void;
}> = ({ isPreview = false, onNotify }) => {
  const [data, setData] = useState<RiderCustomerRequestsData | null>(null);
  const [busy, setBusy] = useState(false);
  const [rejectReason, setRejectReason] = useState<Record<number, string>>({});
  const [rejectOpenId, setRejectOpenId] = useState<number | null>(null);

  const load = useCallback(async () => {
    if (isPreview) return;
    try {
      setData(await api.riderCustomerRequests());
    } catch {
      // silent retry
    }
  }, [isPreview]);

  useEffect(() => {
    load();
    const id = window.setInterval(load, 5000);
    return () => window.clearInterval(id);
  }, [load]);

  const onWs = useCallback(
    (msg: RealtimeMessage) => {
      if (isPreview) return;
      if (msg.event === 'notification') {
        const n = msg.data as AppNotification;
        onNotify?.(`${n.title}: ${n.message}`, n.level === 'error' ? 'err' : 'ok');
        load();
      } else if (msg.event === 'ecosystem_update' || msg.event === 'rider_location') {
        load();
      }
    },
    [isPreview, load, onNotify]
  );

  useRealtime(onWs, !isPreview);

  if (isPreview || !data) return null;

  const act = async (fn: () => Promise<unknown>, okMsg?: string) => {
    setBusy(true);
    try {
      await fn();
      await load();
      if (okMsg) onNotify?.(okMsg, 'ok');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Action failed', 'err');
      await load();
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="space-y-4">
      {/* Online/Offline & Notification Status Strip */}
      <div className="calm-card flex flex-wrap items-center justify-between gap-3 p-4 border-l-4 border-l-teal-500">
        <div className="flex items-center gap-3">
          <div className={`flex h-9 w-9 items-center justify-center rounded-xl ${data.is_online ? 'bg-teal-50 text-teal-600' : 'bg-slate-100 text-slate-400'}`}>
            <Power className="h-4 w-4" />
          </div>
          <div>
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
              Customer Delivery Requests
              <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                data.availability === 'BUSY'
                  ? 'bg-blue-50 text-blue-700'
                  : data.is_online
                  ? 'bg-emerald-50 text-emerald-700'
                  : 'bg-slate-100 text-slate-600'
              }`}>
                {data.availability}
              </span>
              {data.unread_count > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full bg-teal-600 px-2 py-0.5 text-[10px] font-bold text-white">
                  <Bell className="h-2.5 w-2.5" /> {data.unread_count} new
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-500">
              Real-time orders from the Customer Portal (auto-matched by distance &amp; battery)
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={busy}
          onClick={() => act(() => api.riderSetOnline(!data.is_online), data.is_online ? 'You are now Offline.' : 'You are now Online and eligible for orders.')}
          className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition disabled:opacity-60 ${
            data.is_online
              ? 'border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
              : 'bg-slate-900 text-white hover:bg-slate-800'
          }`}
        >
          <Power className="h-3.5 w-3.5" />
          {data.is_online ? 'Online · Go Offline' : 'Offline · Go Online'}
        </button>
      </div>

      {/* Approved Backup Charging Instructions (pushed by Manager Backup Replanner) */}
      {data.notifications
        .filter((n) => n.title.toLowerCase().includes('updated charging'))
        .slice(0, 1)
        .map((n) => (
          <div key={n.id} className="calm-card border-2 border-amber-300 bg-amber-50/70 p-4 text-xs text-amber-950 space-y-1">
            <div className="font-bold">{n.title}</div>
            <p className="text-[11px] leading-relaxed">{n.message}</p>
          </div>
        ))}

      {/* Incoming Customer Order Requests */}
      {data.pending_requests.map((req) => (
        <div key={req.assignment_id} className="calm-card border-2 border-teal-400 bg-teal-50/40 p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="rounded-full bg-teal-600 px-2 py-0.5 text-[10px] font-bold uppercase text-white">
                New Customer Order
              </span>
              <h3 className="mt-1 text-base font-bold text-slate-900">
                {req.order.order_code} · ₹{req.order.total_amount.toFixed(0)}
              </h3>
            </div>
            <div className="text-right text-xs text-slate-600 tabular-nums">
              <div><strong>{req.order.distance_km.toFixed(2)} km</strong> total · ETA ~{req.order.eta_minutes} min</div>
              <div className="text-[10px] text-teal-700">{req.distance_to_pickup_km.toFixed(2)} km to pickup · Req {req.required_battery_pct.toFixed(0)}% SOC</div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2 rounded-xl bg-white/90 p-3 text-xs sm:grid-cols-2">
            <div><span className="text-slate-400">Pickup:</span> <strong className="text-slate-800">{req.order.pickup_name}</strong></div>
            <div><span className="text-slate-400">Drop:</span> <strong className="text-slate-800">{req.order.delivery_address}, {req.order.delivery_area}</strong></div>
            <div><span className="text-slate-400">Customer:</span> <strong className="text-slate-800">{req.order.customer_name} ({req.order.customer_mobile})</strong></div>
            <div><span className="text-slate-400">Items:</span> <strong className="text-slate-800">{req.order.items.map((i) => `${i.quantity}× ${i.item_name}`).join(', ')}</strong></div>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => act(() => api.riderAcceptCustomerOrder(req.assignment_id), `Accepted ${req.order.order_code}!`)}
              className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 py-2.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-60"
            >
              <Check className="h-4 w-4" /> Accept Order
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setRejectOpenId(rejectOpenId === req.assignment_id ? null : req.assignment_id)}
              className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl border border-rose-300 bg-white py-2.5 text-xs font-bold text-rose-700 hover:bg-rose-50 disabled:opacity-60"
            >
              <X className="h-4 w-4" /> Reject Order
            </button>
          </div>

          {rejectOpenId === req.assignment_id && (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-rose-200 bg-white p-3">
              <select
                value={rejectReason[req.assignment_id] || 'Personal unavailability'}
                onChange={(e) => setRejectReason((p) => ({ ...p, [req.assignment_id]: e.target.value }))}
                className="flex-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
              >
                <option>Personal unavailability</option>
                <option>Emergency</option>
                <option>Vehicle issue</option>
                <option>Battery concern</option>
                <option>Too far right now</option>
              </select>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  const r = rejectReason[req.assignment_id] || 'Personal unavailability';
                  setRejectOpenId(null);
                  act(() => api.riderRejectCustomerOrder(req.assignment_id, r), `Rejected ${req.order.order_code} — searching for next eligible rider.`);
                }}
                className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-bold text-white"
              >
                Confirm Reject
              </button>
            </div>
          )}
        </div>
      ))}

      {/* Active Customer Delivery + Live Location Simulation Controls */}
      {data.active_order && (
        <div className="calm-card p-5 space-y-4 border-2 border-emerald-300/80">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <Navigation className="h-4 w-4 text-emerald-600" />
                <h3 className="text-sm font-bold text-slate-900">
                  Active Customer Delivery · {data.active_order.order_code}
                </h3>
              </div>
              <p className="text-[11px] text-slate-500">
                {data.active_order.pickup_name} → {data.active_order.delivery_address}, {data.active_order.delivery_area}
              </p>
            </div>
            <span className="rounded-full bg-teal-50 px-2.5 py-1 text-[10px] font-bold text-teal-700 ring-1 ring-teal-200">
              {data.active_order.status.replace(/_/g, ' ')} · {data.active_order.progress_percent.toFixed(0)}%
            </span>
          </div>

          <CustomerTrackingMap order={data.active_order} heightClass="h-[260px]" />

          {/* Simulation Controls (Rider controls Start / Pause / Resume / Step) */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 p-3">
            <div className="text-xs font-semibold text-slate-700">
              Location Simulation: <span className="text-emerald-700">{data.active_order.sim_running ? 'Moving' : data.active_order.sim_paused ? 'Paused' : 'Ready'}</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {!data.active_order.sim_running && !data.active_order.sim_paused && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => act(() => api.riderCustomerOrderSim(data.active_order!.order_code, 'start'), 'Delivery simulation started! Customer & Manager now see live movement.')}
                  className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-slate-800"
                >
                  <Play className="h-3 w-3" /> Start Sim
                </button>
              )}
              {data.active_order.sim_running && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => act(() => api.riderCustomerOrderSim(data.active_order!.order_code, 'pause'), 'Simulation paused.')}
                  className="inline-flex items-center gap-1 rounded-lg bg-amber-500 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-amber-600"
                >
                  <Pause className="h-3 w-3" /> Pause
                </button>
              )}
              {data.active_order.sim_paused && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => act(() => api.riderCustomerOrderSim(data.active_order!.order_code, 'resume'), 'Simulation resumed.')}
                  className="inline-flex items-center gap-1 rounded-lg bg-teal-600 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-teal-700"
                >
                  <Play className="h-3 w-3" /> Resume
                </button>
              )}
              <button
                type="button"
                disabled={busy}
                onClick={() => act(() => api.riderCustomerOrderSim(data.active_order!.order_code, 'step'))}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
              >
                <StepForward className="h-3 w-3" /> Step
              </button>
            </div>
          </div>

          {/* Lifecycle Status Action Buttons */}
          <div className="flex flex-wrap gap-2">
            {data.active_order.status === 'ORDER_ACCEPTED' && (
              <button
                type="button"
                disabled={busy}
                onClick={() => act(() => api.riderUpdateCustomerOrderStatus(data.active_order!.order_code, 'PICKUP_COMPLETED'), 'Marked Picked Up!')}
                className="flex-1 rounded-xl bg-sky-600 py-2.5 text-xs font-bold text-white hover:bg-sky-700"
              >
                Mark Picked Up
              </button>
            )}
            {(data.active_order.status === 'ORDER_ACCEPTED' || data.active_order.status === 'PICKUP_COMPLETED') && (
              <button
                type="button"
                disabled={busy}
                onClick={() => act(() => api.riderUpdateCustomerOrderStatus(data.active_order!.order_code, 'OUT_FOR_DELIVERY'), 'Order Out for Delivery — simulation started!')}
                className="flex-1 rounded-xl bg-blue-600 py-2.5 text-xs font-bold text-white hover:bg-blue-700"
              >
                Start Out for Delivery
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() => act(() => api.riderUpdateCustomerOrderStatus(data.active_order!.order_code, 'DELIVERED'), 'Order marked Delivered!')}
              className="flex-1 rounded-xl bg-emerald-600 py-2.5 text-xs font-bold text-white hover:bg-emerald-700"
            >
              Complete Delivery
            </button>
          </div>
        </div>
      )}
    </section>
  );
};
