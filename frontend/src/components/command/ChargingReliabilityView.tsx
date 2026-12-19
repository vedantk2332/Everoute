import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  HelpCircle,
  PlugZap,
  RefreshCw,
  ShieldCheck,
  Wrench,
  X,
} from 'lucide-react';
import type { StationReliabilityItem, StationReliabilityOverview, StationStatus } from '../../types';

function statusMeta(st: StationStatus) {
  switch (st) {
    case 'VERIFIED_USABLE':
      return {
        label: 'VERIFIED USABLE',
        badge: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
        dot: 'bg-emerald-500',
        icon: CheckCircle2,
      };
    case 'REPORTED_FAULTY':
      return {
        label: 'REPORTED FAULTY',
        badge: 'bg-rose-50 text-rose-700 ring-rose-200',
        dot: 'bg-rose-500',
        icon: AlertTriangle,
      };
    case 'UNKNOWN_STATUS':
    default:
      return {
        label: 'UNKNOWN STATUS',
        badge: 'bg-amber-50 text-amber-800 ring-amber-200',
        dot: 'bg-amber-500',
        icon: HelpCircle,
      };
  }
}

export const ChargingReliabilityView: React.FC<{
  data: StationReliabilityOverview | null;
  busy: boolean;
  onUpdateStatus: (
    stationCode: string,
    payload: { reliability_status: StationStatus; note: string; estimated_wait_min?: number }
  ) => Promise<void>;
  onGenerateBackup: (stationCode: string) => Promise<void>;
}> = ({ data, busy, onUpdateStatus, onGenerateBackup }) => {
  const [filter, setFilter] = useState<'ALL' | StationStatus>('ALL');
  const [selectedCode, setSelectedCode] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [waitInput, setWaitInput] = useState('');

  const stations = useMemo(() => {
    const list = data?.stations || [];
    if (filter === 'ALL') return list;
    return list.filter((s) => s.reliability_status === filter);
  }, [data, filter]);

  const selected: StationReliabilityItem | null = useMemo(
    () => (data?.stations || []).find((s) => s.station_code === selectedCode) || null,
    [data, selectedCode]
  );

  if (!data) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-xs text-slate-500">
        Loading charging station reliability records…
      </div>
    );
  }

  const handleAction = async (status: StationStatus) => {
    if (!selected) return;
    const defaultNotes: Record<StationStatus, string> = {
      VERIFIED_USABLE: 'Verified operational by manager inspection; connector & power checked.',
      REPORTED_FAULTY: 'Fault reported — charger unavailable pending technician dispatch.',
      UNKNOWN_STATUS: 'Marked unknown pending fresh verification check.',
    };
    await onUpdateStatus(selected.station_code, {
      reliability_status: status,
      note: note.trim() || defaultNotes[status],
      estimated_wait_min: waitInput ? Number(waitInput) : undefined,
    });
    setNote('');
    setWaitInput('');
  };

  return (
    <div className="space-y-5">
      {/* Header Banner */}
      <div className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-slate-900 text-cyan-400">
                <PlugZap className="h-4 w-4" />
              </span>
              <h2 className="text-base font-bold tracking-tight text-slate-900">
                CHARGING STATION RELIABILITY INTELLIGENCE
              </h2>
            </div>
            <p className="mt-1 text-xs text-slate-500">
              Distinguishes registered stations from stations with credible recent operational status.
              Unknown stations are never blindly assumed usable or faulty.
            </p>
          </div>
          <span className="rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1 text-[10px] font-semibold text-amber-800">
            Simulated Verification Data
          </span>
        </div>

        {/* Summary Rows (clean minimal typography & aligned numbers) */}
        <div className="mt-4 divide-y divide-slate-100 border-t border-slate-100 text-xs">
          <div className="flex items-center justify-between py-2.5">
            <span className="inline-flex items-center gap-2 text-slate-600"><span className="h-2 w-2 rounded-full bg-emerald-500" /> Verified Usable</span>
            <span className="font-semibold text-emerald-700 tabular-nums">{data.summary.verified_usable}</span>
          </div>
          <div className="flex items-center justify-between py-2.5">
            <span className="inline-flex items-center gap-2 text-slate-600"><span className="h-2 w-2 rounded-full bg-rose-500" /> Reported Faulty</span>
            <span className="font-semibold text-rose-700 tabular-nums">{data.summary.reported_faulty}</span>
          </div>
          <div className="flex items-center justify-between py-2.5">
            <span className="inline-flex items-center gap-2 text-slate-600"><span className="h-2 w-2 rounded-full bg-slate-400" /> Unknown Status</span>
            <span className="font-semibold text-slate-700 tabular-nums">{data.summary.unknown_status}</span>
          </div>
          <div className="flex items-center justify-between py-2.5">
            <span className="text-slate-600">Requiring Verification</span>
            <span className="font-semibold text-slate-900 tabular-nums">{data.summary.requiring_verification}</span>
          </div>
          <div className="flex items-center justify-between py-2.5">
            <span className="text-slate-600">Affected EVs</span>
            <span className={`font-semibold tabular-nums ${data.summary.affected_vehicles.length > 0 ? 'text-rose-700' : 'text-slate-700'}`}>
              {data.summary.affected_vehicles.length > 0 ? data.summary.affected_vehicles.join(', ') : 'None'}
            </span>
          </div>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-1.5">
        {([
          { id: 'ALL', label: `All Stations (${data.summary.total})` },
          { id: 'VERIFIED_USABLE', label: `Verified Usable (${data.summary.verified_usable})` },
          { id: 'REPORTED_FAULTY', label: `Reported Faulty (${data.summary.reported_faulty})` },
          { id: 'UNKNOWN_STATUS', label: `Unknown Status (${data.summary.unknown_status})` },
        ] as const).map((f) => (
          <button
            key={f.id}
            type="button"
            onClick={() => setFilter(f.id)}
            className={`rounded-lg border px-3 py-1.5 text-[11px] font-semibold transition ${
              filter === f.id
                ? 'border-slate-900 bg-slate-900 text-white'
                : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Station Monitoring Table */}
        <div className={`overflow-hidden rounded-xl border border-slate-200 bg-white ${selected ? 'lg:col-span-7' : 'lg:col-span-12'}`}>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-100 bg-slate-50 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-4 py-3">Station</th>
                  <th className="px-4 py-3">Connectors</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Wait</th>
                  <th className="px-4 py-3 text-right">Confidence</th>
                  <th className="px-4 py-3">Last Verified</th>
                  <th className="px-4 py-3">Affected EVs</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {stations.map((st) => {
                  const meta = statusMeta(st.reliability_status);
                  const isSel = selectedCode === st.station_code;
                  return (
                    <tr
                      key={st.station_code}
                      onClick={() => setSelectedCode(isSel ? null : st.station_code)}
                      className={`cursor-pointer transition ${
                        isSel
                          ? 'bg-cyan-50/60'
                          : st.reliability_status === 'REPORTED_FAULTY'
                          ? 'bg-rose-50/30 hover:bg-rose-50/60'
                          : 'hover:bg-slate-50'
                      }`}
                    >
                      <td className="px-4 py-3">
                        <div className="font-bold text-slate-900">{st.station_code} · {st.station_name}</div>
                        <div className="text-[10.5px] text-slate-500">{st.location}</div>
                      </td>
                      <td className="px-4 py-3 text-slate-600">{st.connectors} · {st.power_kw} kW</td>
                      <td className="px-4 py-3">
                        <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md px-2 py-0.5 text-[10px] font-bold ring-1 ring-inset ${meta.badge}`}>
                          <span className={`h-1.5 w-1.5 rounded-full ${meta.dot}`} />
                          {meta.label}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums font-medium text-slate-700">{st.estimated_wait_min}m</td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        <div className="inline-flex items-center gap-1.5">
                          <div className="h-1.5 w-12 overflow-hidden rounded-full bg-slate-100">
                            <div
                              className={`h-full rounded-full ${st.confidence_pct >= 80 ? 'bg-emerald-500' : st.confidence_pct >= 55 ? 'bg-cyan-500' : 'bg-amber-500'}`}
                              style={{ width: `${st.confidence_pct}%` }}
                            />
                          </div>
                          <span className="font-bold text-slate-800">{st.confidence_pct}%</span>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-slate-600">
                        <div>{st.last_verified_ago}</div>
                        <div className="text-[10px] text-slate-400 truncate max-w-[140px]">{st.report_source}</div>
                      </td>
                      <td className="px-4 py-3">
                        {st.affected_vehicles.length > 0 ? (
                          <span className="font-bold text-slate-800">{st.affected_vehicles.join(', ')}</span>
                        ) : (
                          <span className="text-slate-400">None</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="border-t border-slate-100 bg-slate-50/70 px-4 py-2 text-[10.5px] text-slate-500">
            Click any station row to inspect verification reason, history, report a problem, or generate a backup plan.
          </div>
        </div>

        {/* Station Detail & Action Panel */}
        {selected && (
          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4 lg:col-span-5">
            <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-3">
              <div>
                <div className="text-[10px] font-bold uppercase tracking-wider text-cyan-700">{selected.station_code}</div>
                <h3 className="text-sm font-bold text-slate-900">{selected.station_name}</h3>
                <p className="text-[11px] text-slate-500">{selected.location} · {selected.connectors}</p>
              </div>
              <button type="button" onClick={() => setSelectedCode(null)} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs space-y-1">
              <div className="font-semibold text-slate-800">Why this status?</div>
              <p className="text-slate-600 leading-relaxed">{selected.status_reason}</p>
              <div className="flex items-center gap-3 pt-1 text-[10px] text-slate-500">
                <span className="inline-flex items-center gap-1"><Clock className="h-3 w-3" /> {selected.last_verified_ago}</span>
                <span>Source: {selected.report_source}</span>
              </div>
            </div>

            {/* Update / Report Controls */}
            <div className="space-y-2.5 border-t border-slate-100 pt-3">
              <div className="text-[11px] font-bold text-slate-800">Update Status / Report Problem</div>
              <input
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Verification or fault note (e.g. breaker reset, connector damaged)…"
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs outline-none focus:border-cyan-500"
              />
              <input
                value={waitInput}
                onChange={(e) => setWaitInput(e.target.value)}
                type="number"
                min={0}
                max={120}
                placeholder={`Est. wait minutes (current: ${selected.estimated_wait_min}m)`}
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs outline-none focus:border-cyan-500"
              />
              <div className="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleAction('VERIFIED_USABLE')}
                  className="inline-flex items-center justify-center gap-1 rounded-lg bg-emerald-600 py-2 text-[10.5px] font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  <ShieldCheck className="h-3 w-3" /> Verify
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleAction('REPORTED_FAULTY')}
                  className="inline-flex items-center justify-center gap-1 rounded-lg bg-rose-600 py-2 text-[10.5px] font-bold text-white hover:bg-rose-700 disabled:opacity-50"
                >
                  <Wrench className="h-3 w-3" /> Faulty
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleAction('UNKNOWN_STATUS')}
                  className="inline-flex items-center justify-center gap-1 rounded-lg border border-amber-300 bg-amber-50 py-2 text-[10.5px] font-bold text-amber-800 hover:bg-amber-100 disabled:opacity-50"
                >
                  <HelpCircle className="h-3 w-3" /> Unknown
                </button>
              </div>
              {selected.reliability_status === 'REPORTED_FAULTY' && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onGenerateBackup(selected.station_code)}
                  className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 py-2 text-xs font-bold text-cyan-300 hover:bg-slate-800 disabled:opacity-50"
                >
                  <RefreshCw className="h-3.5 w-3.5" /> Generate Backup Replan for Affected EVs
                </button>
              )}
            </div>

            {/* Station History */}
            <div className="border-t border-slate-100 pt-3">
              <div className="mb-2 text-[11px] font-bold text-slate-800">Verification &amp; Fault History</div>
              <div className="max-h-48 space-y-1.5 overflow-y-auto drawer-scroll">
                {selected.history.map((h) => (
                  <div key={h.id} className="rounded-lg border border-slate-100 bg-slate-50 px-2.5 py-2 text-[10.5px]">
                    <div className="flex items-center justify-between gap-2 font-semibold text-slate-800">
                      <span>{h.new_status.replace('_', ' ')}</span>
                      <span className="text-[9.5px] text-slate-400">{h.reporter_name}</span>
                    </div>
                    <p className="mt-0.5 text-slate-600">{h.note}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
