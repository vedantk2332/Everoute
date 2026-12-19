import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, Play, ShieldAlert, Zap } from 'lucide-react';
import type { DisruptionResult } from '../../types';

const SCENARIOS = [
  {
    id: 'charger_failure',
    title: 'Primary Charger Outage',
    subtitle: 'Simulates a busy DC hub going offline mid-shift and compares standard wait vs reroute.',
  },
  {
    id: 'low_battery_ev',
    title: 'Mid-Shift Low Battery Drop',
    subtitle: 'Tests fleet recovery when an assigned EV drops below the 20% safety reserve.',
  },
  {
    id: 'demand_spike',
    title: 'Evening Order Spike',
    subtitle: 'Evaluates order batching and charging congestion under peak Nagpur dinner demand.',
  },
];

export const ChaosModeView: React.FC<{
  busy: boolean;
  onRunScenario: (scenario: string) => Promise<DisruptionResult | null>;
}> = ({ busy, onRunScenario }) => {
  const [selected, setSelected] = useState<string>(SCENARIOS[0].id);
  const [result, setResult] = useState<DisruptionResult | null>(null);

  const run = async () => {
    const res = await onRunScenario(selected);
    if (res) setResult(res);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-[28px] font-bold tracking-tight text-[#16201b] leading-tight">
              Chaos mode
            </h2>
            <span className="rounded-md bg-[#fbf2dc] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#946b18]">
              LAB
            </span>
          </div>
          <p className="mt-1 text-sm text-[#637069]">
            Stress-test Everoute in an isolated sandbox without altering live customer orders.
          </p>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={run}
          className="inline-flex items-center gap-2 rounded-xl bg-[#d8b35e] px-4 py-2.5 text-xs font-semibold text-[#111d18] shadow-sm transition hover:bg-[#c9a24b] disabled:opacity-50"
        >
          <Play className="h-3.5 w-3.5 fill-current" />
          {busy ? 'Running simulation…' : 'Run scenario'}
        </button>
      </div>

      {/* Scenario Cards */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {SCENARIOS.map((sc) => {
          const active = selected === sc.id;
          return (
            <button
              key={sc.id}
              type="button"
              onClick={() => setSelected(sc.id)}
              className={`rounded-2xl border p-5 text-left transition ${
                active
                  ? 'border-[#14211b] bg-[#14211b] text-white shadow-sm'
                  : 'border-[#e5e7df] bg-white text-[#16201b] hover:bg-[#fafbf8]'
              }`}
            >
              <div className="flex items-center justify-between">
                <span
                  className={`flex h-9 w-9 items-center justify-center rounded-xl ${
                    active ? 'bg-[#d8b35e]/20 text-[#d8b35e]' : 'bg-[#fbf2dc] text-[#946b18]'
                  }`}
                >
                  <Zap className="h-4 w-4" />
                </span>
                {active && (
                  <span className="rounded-full bg-white/15 px-2.5 py-0.5 text-[10px] font-semibold text-[#e6c97a]">
                    Selected
                  </span>
                )}
              </div>
              <h3 className="mt-4 text-sm font-bold">{sc.title}</h3>
              <p className={`mt-1.5 text-xs leading-relaxed ${active ? 'text-white/75' : 'text-[#637069]'}`}>
                {sc.subtitle}
              </p>
            </button>
          );
        })}
      </div>

      {/* Isolated Simulation Result */}
      {result ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#ead9ab] bg-[#fbf7e9] px-5 py-3 text-xs text-[#755713]">
            <span className="inline-flex items-center gap-2 font-medium">
              <ShieldAlert className="h-4 w-4 shrink-0" />
              {result.isolated_notice}
            </span>
            <span className="tabular-nums font-semibold">
              {result.orders_evaluated} orders · {result.station_count_snapshot} stations evaluated
            </span>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="rounded-2xl border border-[#edc7c2] bg-white p-5 space-y-3">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#a63a2e]">
                  <AlertTriangle className="h-4 w-4" />
                  {result.original_plan.label}
                </span>
                <span className="rounded-full bg-[#fbeae7] px-2.5 py-0.5 text-[11px] font-semibold text-[#a63a2e]">
                  {result.original_plan.feasibility}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-3 text-xs tabular-nums">
                <div className="rounded-xl bg-[#f9faf6] p-3">
                  <div className="text-[#6f7c75]">Est. Delay</div>
                  <div className="mt-1 text-lg font-bold text-[#16201b]">{result.original_plan.estimated_delay_min} min</div>
                </div>
                <div className="rounded-xl bg-[#f9faf6] p-3">
                  <div className="text-[#6f7c75]">Charging Downtime</div>
                  <div className="mt-1 text-lg font-bold text-[#16201b]">{result.original_plan.charging_downtime_min} min</div>
                </div>
                <div className="rounded-xl bg-[#f9faf6] p-3">
                  <div className="text-[#6f7c75]">Failed Visits</div>
                  <div className="mt-1 text-lg font-bold text-[#a63a2e]">{result.original_plan.failed_charging_visits}</div>
                </div>
                <div className="rounded-xl bg-[#f9faf6] p-3">
                  <div className="text-[#6f7c75]">Energy Cost</div>
                  <div className="mt-1 text-lg font-bold text-[#16201b]">₹{result.original_plan.estimated_energy_cost_inr}</div>
                </div>
              </div>
            </div>

            <div className="rounded-2xl border border-[#c5dfcc] bg-white p-5 space-y-3">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#286643]">
                  <CheckCircle2 className="h-4 w-4" />
                  {result.optimised_plan.label}
                </span>
                <span className="rounded-full bg-[#e9f4ec] px-2.5 py-0.5 text-[11px] font-semibold text-[#286643]">
                  {result.optimised_plan.feasibility}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-3 text-xs tabular-nums">
                <div className="rounded-xl bg-[#f4faf5] p-3">
                  <div className="text-[#567360]">Est. Delay</div>
                  <div className="mt-1 text-lg font-bold text-[#286643]">{result.optimised_plan.estimated_delay_min} min</div>
                </div>
                <div className="rounded-xl bg-[#f4faf5] p-3">
                  <div className="text-[#567360]">Charging Downtime</div>
                  <div className="mt-1 text-lg font-bold text-[#286643]">{result.optimised_plan.charging_downtime_min} min</div>
                </div>
                <div className="rounded-xl bg-[#f4faf5] p-3">
                  <div className="text-[#567360]">Failures Avoided</div>
                  <div className="mt-1 text-lg font-bold text-[#286643]">{result.savings.failures_avoided}</div>
                </div>
                <div className="rounded-xl bg-[#f4faf5] p-3">
                  <div className="text-[#567360]">Cost Saved</div>
                  <div className="mt-1 text-lg font-bold text-[#286643]">₹{result.savings.cost_saved_inr}</div>
                </div>
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-[#e5e7df] bg-white p-5">
            <div className="text-xs font-bold text-[#16201b]">{result.title}</div>
            <p className="mt-1 text-xs leading-relaxed text-[#5c6962]">{result.explanation}</p>
          </div>
        </div>
      ) : (
        <div className="rounded-2xl border border-dashed border-[#d7dbd1] bg-white px-6 py-12 text-center text-sm text-[#6d7a73]">
          Choose a scenario above and click <strong className="text-[#16201b]">Run scenario</strong> to compare standard vs reliability-aware recovery.
        </div>
      )}
    </div>
  );
};
