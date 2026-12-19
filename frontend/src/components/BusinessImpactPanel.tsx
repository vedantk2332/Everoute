import React, { useEffect, useState } from 'react';
import { BarChart3, CheckCircle2, Cpu, IndianRupee, Leaf, RotateCcw, SlidersHorizontal } from 'lucide-react';
import type {
  BusinessAssumptions,
  BusinessImpact,
  DashboardData,
  IntegrationItem,
  SustainabilityImpact,
} from '../types';
import { StatusBadge } from './StatusBadge';

export const BusinessImpactPanel: React.FC<{
  business: BusinessImpact;
  assumptions?: BusinessAssumptions;
  sustainability: SustainabilityImpact;
  analytics: DashboardData['analytics'];
  integrations: IntegrationItem[];
  onSaveAssumptions: (updates: Partial<BusinessAssumptions>) => Promise<void>;
  onResetAssumptions: () => Promise<void>;
  busy?: boolean;
}> = ({
  business,
  assumptions,
  sustainability,
  analytics,
  integrations,
  onSaveAssumptions,
  onResetAssumptions,
  busy = false,
}) => {
  const [period, setPeriod] = useState<'daily' | 'weekly' | 'monthly'>('daily');
  const [showEditor, setShowEditor] = useState(false);
  const [form, setForm] = useState<Partial<BusinessAssumptions>>({});

  useEffect(() => {
    if (assumptions) {
      setForm({
        fleet_size: assumptions.fleet_size,
        avg_daily_deliveries: assumptions.avg_daily_deliveries,
        operating_km_per_shift: assumptions.operating_km_per_shift ?? 0,
        electricity_rate_inr_per_kwh: assumptions.electricity_rate_inr_per_kwh,
        petrol_price_inr_per_liter: assumptions.petrol_price_inr_per_liter,
        ev_efficiency_kwh_per_km: assumptions.ev_efficiency_kwh_per_km,
        petrol_liters_per_km: assumptions.petrol_liters_per_km,
        shifts_per_day: assumptions.shifts_per_day,
        operating_days_per_year: assumptions.operating_days_per_year,
      });
    }
  }, [assumptions]);

  const mult = period === 'daily' ? 1 : period === 'weekly' ? 7 : 30;
  const periodLabel =
    period === 'daily'
      ? 'Current session baseline (not multi-day historical records)'
      : period === 'weekly'
      ? 'Linear ×7 projection from current session'
      : 'Linear ×30 projection from current session';

  const handleApply = async (e: React.FormEvent) => {
    e.preventDefault();
    await onSaveAssumptions({
      fleet_size: Number(form.fleet_size),
      avg_daily_deliveries: Number(form.avg_daily_deliveries),
      operating_km_per_shift: Number(form.operating_km_per_shift || 0),
      electricity_rate_inr_per_kwh: Number(form.electricity_rate_inr_per_kwh),
      petrol_price_inr_per_liter: Number(form.petrol_price_inr_per_liter),
      ev_efficiency_kwh_per_km: Number(form.ev_efficiency_kwh_per_km),
      petrol_liters_per_km: Number(form.petrol_liters_per_km),
      shifts_per_day: Number(form.shifts_per_day),
      operating_days_per_year: Number(form.operating_days_per_year),
    });
  };

  return (
    <div className="space-y-6">
      <section className="calm-card p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
              <IndianRupee className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">Business Intelligence &amp; EV vs Petrol Economics</h3>
              <p className="text-xs text-slate-500">{business.label}</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-800 ring-1 ring-amber-200">
              Calculated Estimate / Projected
            </span>
            <button
              type="button"
              onClick={() => setShowEditor((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <SlidersHorizontal className="h-3.5 w-3.5 text-emerald-600" />
              {showEditor ? 'Hide Assumptions' : 'Edit Assumptions'}
            </button>
          </div>
        </div>

        {showEditor && assumptions && (
          <form onSubmit={handleApply} className="mt-4 rounded-2xl border border-slate-200 bg-slate-50 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-bold text-slate-800">
                Configurable Financial Assumptions (all KPIs recalculate live on backend)
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={onResetAssumptions}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 hover:text-slate-900"
              >
                <RotateCcw className="h-3 w-3" /> Reset Defaults
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5 text-xs">
              {[
                { key: 'fleet_size', label: 'Fleet size (EVs)', step: '1', min: '1' },
                { key: 'avg_daily_deliveries', label: 'Daily deliveries', step: '1', min: '1' },
                { key: 'operating_km_per_shift', label: 'Km/shift (0 = auto)', step: '1', min: '0' },
                { key: 'electricity_rate_inr_per_kwh', label: 'Electricity (₹/kWh)', step: '0.1', min: '0.5' },
                { key: 'petrol_price_inr_per_liter', label: 'Petrol (₹/L)', step: '0.5', min: '1' },
                { key: 'ev_efficiency_kwh_per_km', label: 'EV kWh/km', step: '0.002', min: '0.01' },
                { key: 'petrol_liters_per_km', label: 'Petrol L/km', step: '0.001', min: '0.01' },
                { key: 'shifts_per_day', label: 'Shifts/day', step: '1', min: '1' },
                { key: 'operating_days_per_year', label: 'Days/year', step: '1', min: '1' },
              ].map((f) => (
                <label key={f.key} className="block space-y-1">
                  <span className="text-[10px] font-semibold text-slate-500">{f.label}</span>
                  <input
                    type="number"
                    step={f.step}
                    min={f.min}
                    value={(form as Record<string, number>)[f.key] ?? ''}
                    onChange={(e) => setForm((prev) => ({ ...prev, [f.key]: Number(e.target.value) }))}
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800 tabular-nums"
                  />
                </label>
              ))}
            </div>
            <div className="flex items-center justify-between pt-1">
              <span className="text-[11px] text-slate-500">
                Current auto-measured shift EV distance: <strong>{assumptions.measured_shift_ev_km ?? 0} km</strong> (round-trip)
              </span>
              <button
                type="submit"
                disabled={busy}
                className="rounded-xl bg-emerald-600 px-4 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-60"
              >
                Recalculate KPIs
              </button>
            </div>
          </form>
        )}

        <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50/50 p-4">
            <div className="text-xs font-medium text-emerald-800">Projected Annual Savings</div>
            <div className="mt-1 text-3xl font-bold text-emerald-900 tabular-nums">
              ₹{business.annual_estimated_savings_inr.toLocaleString('en-IN')}
            </div>
            <div className="mt-1 text-[11px] text-emerald-700">{business.savings_percent}% OpEx reduction vs petrol</div>
          </div>
          <div className="rounded-2xl bg-slate-50 p-4">
            <div className="text-xs text-slate-500">Projected Monthly Cost</div>
            <div className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">
              ₹{(business.monthly_ev_cost_inr ?? 0).toLocaleString('en-IN')}
            </div>
            <div className="mt-1 text-[11px] text-slate-500">
              vs ₹{(business.monthly_baseline_cost_inr ?? 0).toLocaleString('en-IN')} petrol (save ₹{business.monthly_savings_inr.toLocaleString('en-IN')})
            </div>
          </div>
          <div className="rounded-2xl bg-slate-50 p-4">
            <div className="text-xs text-slate-500">Cost per Delivery (EV vs Petrol)</div>
            <div className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">
              ₹{business.cost_per_delivery_inr.toFixed(2)}
              <span className="ml-1.5 text-xs font-medium text-slate-400 line-through">
                ₹{(business.petrol_cost_per_delivery_inr ?? 0).toFixed(2)}
              </span>
            </div>
            <div className="mt-1 text-[11px] text-slate-500">
              ₹{business.cost_per_km_inr.toFixed(2)}/km EV vs ₹{(business.petrol_cost_per_km_inr ?? 0).toFixed(2)}/km petrol
            </div>
          </div>
          <div className="rounded-2xl bg-slate-50 p-4">
            <div className="text-xs text-slate-500">Daily Fleet OpEx</div>
            <div className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">
              ₹{(business.daily_ev_cost_inr ?? 0).toFixed(2)}
            </div>
            <div className="mt-1 text-[11px] text-slate-500">
              Grouping saved {business.distance_avoided_shift_km.toFixed(2)} km/shift ({business.grouping_distance_saving_pct ?? 0}%)
            </div>
          </div>
        </div>

        {/* Traceable per-shift breakdown */}
        <div className="mt-4 overflow-x-auto rounded-xl border border-slate-100">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-[10px] font-semibold uppercase text-slate-500">
              <tr>
                <th className="px-4 py-2">Cost Component (Per Shift)</th>
                <th className="px-4 py-2 text-right">Petrol Baseline</th>
                <th className="px-4 py-2 text-right">Everoute EV</th>
                <th className="px-4 py-2 text-right">Data Label</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 tabular-nums">
              <tr>
                <td className="px-4 py-2 text-slate-700">Fuel / Electricity</td>
                <td className="px-4 py-2 text-right text-slate-600">₹{(business.shift_petrol_fuel_cost_inr ?? 0).toFixed(2)}</td>
                <td className="px-4 py-2 text-right font-semibold text-emerald-700">₹{business.shift_energy_cost_inr.toFixed(2)}</td>
                <td className="px-4 py-2 text-right text-[10px] text-amber-700 font-semibold">Calculated</td>
              </tr>
              <tr>
                <td className="px-4 py-2 text-slate-700">Routine Maintenance</td>
                <td className="px-4 py-2 text-right text-slate-600">₹{(business.shift_petrol_maintenance_cost_inr ?? 0).toFixed(2)}</td>
                <td className="px-4 py-2 text-right font-semibold text-emerald-700">₹{(business.shift_ev_maintenance_cost_inr ?? 0).toFixed(2)}</td>
                <td className="px-4 py-2 text-right text-[10px] text-amber-700 font-semibold">Benchmark</td>
              </tr>
              <tr className="bg-slate-50/70 font-bold">
                <td className="px-4 py-2 text-slate-900">Total per Shift</td>
                <td className="px-4 py-2 text-right text-slate-700">₹{business.shift_baseline_cost_inr.toFixed(2)}</td>
                <td className="px-4 py-2 text-right text-emerald-800">₹{business.shift_ev_cost_inr.toFixed(2)}</td>
                <td className="px-4 py-2 text-right text-[10px] text-slate-500">Projected ×Year</td>
              </tr>
            </tbody>
          </table>
        </div>

        <p className="mt-4 rounded-xl bg-slate-50 px-4 py-2.5 text-[11px] text-slate-600">
          <strong>Formula:</strong> {business.formula} · <strong>Active assumptions:</strong> {business.assumptions}
        </p>
      </section>

      <section className="calm-card p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-teal-50 text-teal-700">
              <Leaf className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">CO₂ &amp; Sustainability Impact</h3>
              <p className="text-xs text-slate-500">{sustainability.label}</p>
            </div>
          </div>
          <span className="rounded-full bg-slate-100 px-3 py-1 text-[11px] font-semibold text-slate-600">
            Grid Factor: {sustainability.grid_factor_kg_per_kwh} kg CO₂/kWh
          </span>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-2xl border border-teal-200 bg-teal-50/40 p-4">
            <div className="text-xs font-medium text-teal-800">CO₂ Avoided / Year (Projected)</div>
            <div className="mt-1 text-3xl font-bold text-teal-900 tabular-nums">{sustainability.annual_co2_avoided_kg.toFixed(1)} kg</div>
            <div className="mt-1 text-[11px] text-teal-700">{sustainability.monthly_co2_avoided_kg.toFixed(1)} kg / month avoided</div>
          </div>
          <div className="rounded-2xl bg-slate-50 p-4">
            <div className="text-xs text-slate-500">Baseline Petrol (Shift)</div>
            <div className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">{sustainability.shift_baseline_co2_kg.toFixed(2)} kg</div>
            <div className="mt-1 text-[11px] text-slate-500">Factor: {sustainability.baseline_factor_kg_per_km} kg CO₂/km</div>
          </div>
          <div className="rounded-2xl bg-slate-50 p-4">
            <div className="text-xs text-slate-500">EV Grid Emissions (Shift)</div>
            <div className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">{sustainability.shift_ev_co2_kg.toFixed(2)} kg</div>
            <div className="mt-1 text-[11px] text-slate-500">from {sustainability.shift_ev_kwh.toFixed(2)} kWh electricity used</div>
          </div>
          <div className="rounded-2xl bg-slate-50 p-4">
            <div className="text-xs text-slate-500">Net Avoided (Shift)</div>
            <div className="mt-1 text-2xl font-bold text-emerald-700 tabular-nums">{sustainability.shift_co2_avoided_kg.toFixed(2)} kg</div>
            <div className="mt-1 text-[11px] text-slate-500">across {sustainability.shift_km} km</div>
          </div>
        </div>
        <p className="mt-4 rounded-xl bg-slate-50 px-4 py-2.5 text-[11px] text-slate-600">
          <strong>Formula:</strong> {sustainability.formula}. Electricity generation emits CO₂ — EV operation is <strong>not</strong> zero-emission.
        </p>
      </section>

      <section className="calm-card p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-50 text-sky-700">
              <BarChart3 className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">Operational Analytics</h3>
              <p className="text-xs text-slate-500">{periodLabel}</p>
            </div>
          </div>
          <div className="flex gap-1 rounded-xl bg-slate-100 p-1">
            {(['daily', 'weekly', 'monthly'] as const).map((p) => (
              <button
                key={p}
                onClick={() => setPeriod(p)}
                className={`rounded-lg px-3 py-1 text-xs font-semibold capitalize transition ${
                  period === p ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                {p}
              </button>
            ))}
          </div>
        </div>
        <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {[
            { label: 'Total Orders', value: `${analytics.total_orders * mult}`, tag: period === 'daily' ? 'Recorded' : 'Projected' },
            { label: 'Delivered', value: `${analytics.delivered_orders * mult}`, tag: period === 'daily' ? 'Recorded' : 'Projected' },
            { label: 'Grouped Orders', value: `${analytics.grouped_orders * mult}`, tag: period === 'daily' ? 'Calculated' : 'Projected' },
            { label: 'Distance Saved', value: `${((analytics.total_distance_saved_km ?? 0) * mult).toFixed(1)} km`, tag: `${analytics.route_reduction_pct ?? 0}% cut` },
            { label: 'Avg Distance', value: `${analytics.avg_delivery_distance_km} km`, tag: 'Simulated' },
            { label: 'Avg Duration', value: `${analytics.avg_duration_minutes} min`, tag: 'Estimated' },
            { label: 'Fleet Utilisation', value: `${analytics.fleet_utilisation_pct}%`, tag: 'Live' },
            { label: 'EV Availability', value: `${analytics.ev_availability_pct}%`, tag: 'Live' },
            { label: 'Rider Availability', value: `${analytics.rider_availability_pct}%`, tag: 'Live' },
            { label: 'Acceptance Rate', value: `${analytics.rider_acceptance_rate_pct}%`, tag: 'Recorded' },
            { label: 'Reassignments', value: `${analytics.reassignment_frequency}`, tag: 'Recorded' },
            { label: 'Open Issues', value: `${analytics.open_issues}`, tag: 'Recorded' },
          ].map((m) => (
            <div key={m.label} className="rounded-xl bg-slate-50 p-3.5">
              <div className="text-[11px] text-slate-500">{m.label}</div>
              <div className="mt-1 text-xl font-bold text-slate-900 tabular-nums">{m.value}</div>
              <div className="mt-0.5 text-[10px] font-medium text-slate-400">{m.tag}</div>
            </div>
          ))}
        </div>
      </section>

      <section className="calm-card p-6">
        <div className="flex items-center gap-2.5 border-b border-slate-100 pb-4">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-100 text-slate-700">
            <Cpu className="h-4 w-4" />
          </div>
          <div>
            <h3 className="text-base font-bold text-slate-900">Architecture &amp; Future Integrations</h3>
            <p className="text-xs text-slate-500">Honest status of what is implemented today vs planned integrations</p>
          </div>
        </div>
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {integrations.map((item) => (
            <div key={item.name} className="rounded-xl border border-slate-100 bg-slate-50/70 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-900">{item.name}</span>
                <CheckCircle2 className={`h-3.5 w-3.5 shrink-0 ${item.status === 'Implemented' ? 'text-emerald-600' : 'text-slate-300'}`} />
              </div>
              <div className="mt-1.5"><StatusBadge status={item.status} /></div>
              <p className="mt-1.5 text-[11px] text-slate-500">{item.detail}</p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
};
