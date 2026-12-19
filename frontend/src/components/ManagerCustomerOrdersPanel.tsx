import React, { useState } from 'react';
import { RefreshCw, Repeat2, RotateCcw, Route as RouteIcon, ShoppingBag } from 'lucide-react';
import type { ManagerCustomerOverview } from '../types';

function statusStyle(status: string): { dot: string; text: string } {
  switch (status) {
    case 'DELIVERED':
      return { dot: 'bg-emerald-500', text: 'text-emerald-700' };
    case 'OUT_FOR_DELIVERY':
    case 'PICKUP_COMPLETED':
    case 'ORDER_ACCEPTED':
      return { dot: 'bg-blue-500', text: 'text-blue-700' };
    case 'RIDER_ASSIGNED':
      return { dot: 'bg-slate-700', text: 'text-slate-800' };
    case 'FINDING_RIDER':
    case 'RIDER_REJECTED':
      return { dot: 'bg-amber-500', text: 'text-amber-700' };
    case 'ORDER_CANCELLED':
    case 'ASSIGNMENT_FAILED':
      return { dot: 'bg-rose-500', text: 'text-rose-700' };
    default:
      return { dot: 'bg-slate-400', text: 'text-slate-600' };
  }
}

export const ManagerCustomerOrdersPanel: React.FC<{
  overview: ManagerCustomerOverview | null;
  busy: boolean;
  onRetryPending: () => void;
  onGroupAllocate?: () => void;
  onResetDemo: () => void;
  onAssignOrder?: (orderCode: string, vehicleCode?: string) => void;
  onGenerateRoute?: (orderCode: string) => void;
  onReassignOrder?: (orderCode: string, vehicleCode?: string) => void;
}> = ({
  overview,
  busy,
  onRetryPending,
  onGroupAllocate,
  onResetDemo,
  onAssignOrder,
  onGenerateRoute,
  onReassignOrder,
}) => {
  const [evPick, setEvPick] = useState<Record<string, string>>({});

  if (!overview) return null;

  return (
    <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-100 text-slate-700">
            <ShoppingBag className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Orders &amp; Deliveries</h2>
            <p className="text-[11px] text-slate-500">
              Live customer orders · {overview.battery_reserve_pct}% battery reserve enforced
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {overview.stats.pending_assignment > 0 && onGroupAllocate && (
            <button
              type="button"
              disabled={busy}
              onClick={onGroupAllocate}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-[11px] font-medium text-white hover:bg-slate-800 disabled:opacity-50"
            >
              <RouteIcon className="h-3.5 w-3.5" /> Group &amp; Balance ({overview.stats.pending_assignment})
            </button>
          )}
          {overview.stats.pending_assignment > 0 && (
            <button
              type="button"
              disabled={busy}
              onClick={onRetryPending}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCw className="h-3.5 w-3.5" /> Retry Unassigned
            </button>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={onResetDemo}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50"
          >
            <RotateCcw className="h-3.5 w-3.5" /> Reset
          </button>
        </div>
      </div>

      {/* Minimal Numeric Summary */}
      <div className="grid grid-cols-3 divide-x divide-slate-100 border-b border-slate-100 text-center sm:grid-cols-6">
        {[
          { label: 'Total', value: overview.stats.total, cls: 'text-slate-900' },
          { label: 'Unassigned', value: overview.stats.pending_assignment, cls: overview.stats.pending_assignment > 0 ? 'text-amber-700' : 'text-slate-700' },
          { label: 'Assigned', value: overview.stats.assigned, cls: 'text-slate-900' },
          { label: 'Active', value: overview.stats.active, cls: 'text-slate-900' },
          { label: 'Delivered', value: overview.stats.delivered, cls: 'text-emerald-700' },
          { label: 'Free / Busy', value: `${overview.stats.riders_available} / ${overview.stats.riders_busy}`, cls: 'text-slate-900' },
        ].map((k) => (
          <div key={k.label} className="px-3 py-3">
            <div className="text-[10px] font-medium uppercase tracking-wider text-slate-400">{k.label}</div>
            <div className={`mt-0.5 text-sm font-semibold tabular-nums ${k.cls}`}>{k.value}</div>
          </div>
        ))}
      </div>

      {/* Structured EV Rider Grid (clean labels, separate fields, mini battery indicator) */}
      <div className="border-b border-slate-100 bg-slate-50/40 px-5 py-4">
        <div className="mb-2.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
          EV Fleet &amp; Rider Status
        </div>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
          {overview.riders.map((r) => {
            const isLow = r.battery_percent <= 20;
            const availLabel = !r.is_online ? 'Offline' : r.availability === 'BUSY' ? 'Busy' : 'Available';
            const dotCls = !r.is_online ? 'bg-slate-400' : r.availability === 'BUSY' ? 'bg-blue-500' : isLow ? 'bg-rose-500' : 'bg-emerald-500';
            return (
              <div
                key={r.user_id}
                className="rounded-lg border border-slate-200/80 bg-white p-3 space-y-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-slate-900">{r.vehicle_code}</div>
                    <div className="truncate text-[11px] text-slate-600">{r.name}</div>
                  </div>
                  <span className="inline-flex shrink-0 items-center gap-1 text-[10.5px] font-medium text-slate-600">
                    <span className={`h-1.5 w-1.5 rounded-full ${dotCls}`} />
                    {availLabel}
                  </span>
                </div>

                {/* Battery percentage + mini indicator */}
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[10.5px]">
                    <span className="text-slate-400">Battery</span>
                    <span className={`font-semibold tabular-nums ${isLow ? 'text-rose-600' : 'text-slate-800'}`}>
                      {r.battery_percent.toFixed(0)}%
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                    <div
                      className={`h-full rounded-full ${isLow ? 'bg-rose-500' : 'bg-emerald-500'}`}
                      style={{ width: `${Math.max(4, Math.min(100, r.battery_percent))}%` }}
                    />
                  </div>
                </div>

                {/* Active & Completed orders separated */}
                <div className="flex items-center justify-between border-t border-slate-100 pt-2 text-[10.5px] text-slate-500 tabular-nums">
                  <span>Active: <strong className="text-slate-800">{r.active_orders_count ?? 0}</strong></span>
                  <span>Done: <strong className="text-slate-800">{r.completed_orders_count ?? 0}</strong></span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Clean, Aligned Orders Table */}
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-100 bg-white text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            <tr>
              <th className="px-5 py-3">Order ID</th>
              <th className="px-4 py-3">Customer</th>
              <th className="px-4 py-3">Pickup → Drop</th>
              <th className="px-4 py-3">Assigned Rider / EV</th>
              <th className="px-4 py-3">Progress</th>
              <th className="px-4 py-3 text-right">Amount</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-5 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {overview.orders.map((o) => {
              const isClosed = o.status === 'DELIVERED' || o.status === 'ORDER_CANCELLED';
              const isAssigned = Boolean(o.assigned_rider_id && o.assigned_vehicle_code);
              const pick = evPick[o.order_code] || '';
              const st = statusStyle(o.status);
              return (
                <tr key={o.order_code} className="hover:bg-slate-50/70">
                  <td className="px-5 py-3.5 font-semibold text-slate-900 whitespace-nowrap">
                    {o.order_code}
                    {o.group_code && (
                      <div className="text-[10px] font-normal text-slate-500">{o.group_code} · Stop {o.stop_sequence || 1}</div>
                    )}
                  </td>
                  <td className="px-4 py-3.5">
                    <div className="font-medium text-slate-800">{o.customer_name}</div>
                    <div className="text-[10.5px] text-slate-400">{o.customer_mobile}</div>
                  </td>
                  <td className="px-4 py-3.5 text-slate-700">
                    <div>{o.pickup_name} → <strong className="font-semibold text-slate-900">{o.delivery_area}</strong></div>
                    <div className="text-[10.5px] text-slate-400 tabular-nums">{o.distance_km.toFixed(1)} km</div>
                  </td>
                  <td className="px-4 py-3.5 text-slate-700">
                    {o.rider ? (
                      <div>
                        <div className="font-medium text-slate-900">{o.rider.vehicle_code} · {o.rider.name}</div>
                        <div className="text-[10.5px] text-slate-400 tabular-nums">{o.rider.battery_percent.toFixed(0)}% · {o.rider.session_active ? 'Signed In' : 'Signed Out'}</div>
                      </div>
                    ) : (
                      <span className="text-slate-400">Unassigned</span>
                    )}
                  </td>
                  <td className="px-4 py-3.5 tabular-nums">
                    <div className="flex items-center gap-2">
                      <div className="h-1.5 w-14 overflow-hidden rounded-full bg-slate-100">
                        <div
                          className={`h-full rounded-full ${o.status === 'DELIVERED' ? 'bg-emerald-500' : 'bg-slate-700'}`}
                          style={{ width: `${Math.max(0, Math.min(100, o.progress_percent))}%` }}
                        />
                      </div>
                      <span className="text-[11px] font-medium text-slate-700">{o.progress_percent.toFixed(0)}%</span>
                    </div>
                  </td>
                  <td className="px-4 py-3.5 text-right font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                    ₹{o.total_amount.toFixed(0)}
                  </td>
                  <td className="px-4 py-3.5 whitespace-nowrap">
                    <span className={`inline-flex items-center gap-1.5 text-[11px] font-medium ${st.text}`}>
                      <span className={`h-1.5 w-1.5 rounded-full ${st.dot}`} />
                      {o.status.replace(/_/g, ' ')}
                    </span>
                  </td>
                  <td className="px-5 py-3.5 text-right whitespace-nowrap">
                    {!isClosed && (
                      <div className="inline-flex items-center gap-1.5">
                        <select
                          value={pick}
                          onChange={(e) => setEvPick((p) => ({ ...p, [o.order_code]: e.target.value }))}
                          className="rounded-md border border-slate-200 bg-white px-1.5 py-1 text-[10.5px] text-slate-700"
                        >
                          <option value="">Auto</option>
                          {overview.riders.map((r) => (
                            <option key={r.user_id} value={r.vehicle_code || ''}>
                              {r.vehicle_code} ({r.battery_percent.toFixed(0)}%)
                            </option>
                          ))}
                        </select>
                        {!isAssigned && onAssignOrder && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => onAssignOrder(o.order_code, pick || undefined)}
                            className="rounded-md bg-slate-900 px-2.5 py-1 text-[10.5px] font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                          >
                            Assign
                          </button>
                        )}
                        {isAssigned && onGenerateRoute && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => onGenerateRoute(o.order_code)}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[10.5px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                            title="Refresh EV-specific route across all maps"
                          >
                            <RouteIcon className="h-3 w-3" /> Route
                          </button>
                        )}
                        {isAssigned && onReassignOrder && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => onReassignOrder(o.order_code, pick || undefined)}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[10.5px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                            title="Reassign order safely"
                          >
                            <Repeat2 className="h-3 w-3" /> Reassign
                          </button>
                        )}
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
            {overview.orders.length === 0 && (
              <tr>
                <td colSpan={8} className="px-5 py-10 text-center text-xs text-slate-400">
                  No customer orders placed yet. Place an order from the Customer Portal to see it appear live here.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
};
