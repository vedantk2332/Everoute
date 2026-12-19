import React from 'react';
import { AlertTriangle, Bell, CheckCircle2, Info, XCircle } from 'lucide-react';
import type { SystemEvent } from '../types';

const LEVEL_MAP: Record<string, { bg: string; icon: React.ComponentType<{ className?: string }>; color: string }> = {
  success: { bg: 'bg-emerald-50/70 border-emerald-200/80', icon: CheckCircle2, color: 'text-emerald-600' },
  warning: { bg: 'bg-amber-50/80 border-amber-200', icon: AlertTriangle, color: 'text-amber-600' },
  error: { bg: 'bg-rose-50 border-rose-200', icon: XCircle, color: 'text-rose-600' },
  info: { bg: 'bg-slate-50 border-slate-200/80', icon: Info, color: 'text-sky-600' },
};

export const NotificationFeed: React.FC<{
  events: SystemEvent[];
  title?: string;
  maxHeightClass?: string;
  embedded?: boolean;
  fullHeight?: boolean;
  highlightIds?: Set<number>;
}> = ({
  events,
  title = 'Live Activity',
  maxHeightClass = 'max-h-[420px]',
  embedded = false,
  fullHeight = false,
  highlightIds,
}) => (
  <div
    className={`${embedded ? 'bg-transparent' : 'calm-card'} ${
      fullHeight ? 'flex h-full min-h-0 flex-col' : ''
    } overflow-hidden`}
  >
    <div className="shrink-0 flex items-center justify-between border-b border-slate-100 bg-white/90 px-4 py-2.5 sm:px-4 sm:py-3">
      <div className="flex items-center gap-2">
        <Bell className="h-4 w-4 text-emerald-600" />
        <h3 className="text-sm font-bold text-slate-900">{title}</h3>
      </div>
      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-500 tabular-nums">
        {events.length}
      </span>
    </div>

    <div
      className={`drawer-scroll space-y-2 overflow-y-auto p-3 sm:p-3.5 ${
        fullHeight ? 'flex-1 min-h-0' : maxHeightClass
      }`}
    >
      {events.length === 0 ? (
        <p className="py-6 text-center text-xs text-slate-400">No activity recorded yet.</p>
      ) : (
        events.map((n) => {
          const st = LEVEL_MAP[n.level] || LEVEL_MAP.info;
          const Icon = st.icon;
          const isNew = Boolean(highlightIds && highlightIds.has(n.id));
          return (
            <div
              key={n.id}
              className={`flex items-start gap-2.5 rounded-xl border px-3 py-2.5 text-xs transition ${st.bg} ${
                isNew ? 'ring-1 ring-emerald-400/70 shadow-sm' : ''
              }`}
            >
              <Icon className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${st.color}`} />
              <div className="min-w-0 flex-1">
                <p className="leading-snug text-slate-800">{n.message}</p>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-[10px] font-medium text-slate-400 tabular-nums">
                  <span>{n.timestamp}</span>
                  {isNew && (
                    <span className="rounded-full bg-emerald-600 px-1.5 py-0 text-[9px] font-bold uppercase tracking-wide text-white">
                      New
                    </span>
                  )}
                  {n.vehicle_code && <span className="font-semibold text-slate-600">{n.vehicle_code}</span>}
                  {n.group_id && <span className="text-violet-600">{n.group_id}</span>}
                  {n.order_id && <span>#{n.order_id}</span>}
                </div>
              </div>
            </div>
          );
        })
      )}
    </div>
  </div>
);
