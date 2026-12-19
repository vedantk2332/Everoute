import React from 'react';
import { BarChart3 } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { BusinessAssumptions, CommandAnalyticsResponse, DashboardData } from '../../types';
import { BusinessImpactPanel } from '../BusinessImpactPanel';

export const PerformanceAnalyticsView: React.FC<{
  analytics: CommandAnalyticsResponse | null;
  dashboard: DashboardData;
  busy: boolean;
  onSaveAssumptions: (updates: Partial<BusinessAssumptions>) => Promise<void>;
  onResetAssumptions: () => Promise<void>;
}> = ({ analytics, dashboard, busy, onSaveAssumptions, onResetAssumptions }) => {
  return (
    <div className="space-y-6">
      {analytics && (
        <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
            <div className="flex items-center gap-2.5">
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-slate-900 text-emerald-400">
                <BarChart3 className="h-4 w-4" />
              </span>
              <div>
                <h2 className="text-base font-bold tracking-tight text-slate-900">
                  STANDARD DISPATCH vs RELIABILITY-AWARE DISPATCH
                </h2>
                <p className="text-[11px] text-slate-500">{analytics.disclosure}</p>
              </div>
            </div>
            <span className="rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1 text-[10px] font-semibold text-amber-800">
              Calculated · Same Fleet &amp; Orders
            </span>
          </div>

          {/* Calculated KPI Row */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6 tabular-nums">
            {[
              { label: 'Successful Charges', value: analytics.kpis.successful_charging_visits, accent: 'border-emerald-500' },
              { label: 'Charging Downtime', value: `${analytics.kpis.charging_downtime_min}m`, accent: 'border-cyan-500' },
              { label: 'Completion Rate', value: `${analytics.kpis.delivery_completion_rate_pct}%`, accent: 'border-emerald-500' },
              { label: 'Failures Avoided', value: analytics.kpis.charging_failures_avoided, accent: 'border-teal-500' },
              { label: 'Additional km', value: `${analytics.kpis.additional_km} km`, accent: 'border-amber-500' },
              { label: 'Est. Energy Cost', value: `₹${analytics.kpis.estimated_energy_cost_inr}`, accent: 'border-slate-700' },
            ].map((k) => (
              <div key={k.label} className={`border-l-2 ${k.accent} pl-3`}>
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">{k.label}</div>
                <div className="mt-0.5 text-lg font-bold text-slate-900">{k.value}</div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            <div className="h-[260px] lg:col-span-7">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={analytics.comparison} margin={{ top: 8, right: 12, left: -10, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="metric" tick={{ fontSize: 10, fill: '#475569' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#475569' }} />
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar dataKey="standard" name="Standard Dispatch" fill="#94a3b8" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="reliability_aware" name="Reliability-Aware" fill="#10b981" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>

            <div className="overflow-x-auto rounded-xl border border-slate-200 lg:col-span-5">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-[10px] font-semibold uppercase text-slate-500">
                  <tr>
                    <th className="px-3 py-2.5">Metric</th>
                    <th className="px-3 py-2.5 text-right">Standard</th>
                    <th className="px-3 py-2.5 text-right">Reliability</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {analytics.comparison.map((row) => (
                    <tr key={row.metric}>
                      <td className="px-3 py-2 font-medium text-slate-700">{row.metric}</td>
                      <td className="px-3 py-2 text-right text-slate-500">
                        {row.unit === '₹' ? `₹${row.standard}` : `${row.standard} ${row.unit}`}
                      </td>
                      <td className="px-3 py-2 text-right font-bold text-emerald-700">
                        {row.unit === '₹' ? `₹${row.reliability_aware}` : `${row.reliability_aware} ${row.unit}`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      )}

      {/* Existing Business Impact & CO2 Economics preserved cleanly */}
      <BusinessImpactPanel
        business={dashboard.business_impact}
        assumptions={dashboard.business_assumptions}
        sustainability={dashboard.sustainability}
        analytics={dashboard.analytics}
        integrations={dashboard.integrations}
        busy={busy}
        onSaveAssumptions={onSaveAssumptions}
        onResetAssumptions={onResetAssumptions}
      />
    </div>
  );
};
