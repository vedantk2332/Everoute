import React, { useMemo, useState } from 'react';
import {
  Activity,
  ArrowRight,
  CheckCircle2,
  ClipboardList,
  MapPin,
  RefreshCw,
  Truck,
} from 'lucide-react';
import type {
  DashboardData,
  ManagerCustomerOverview,
  StationReliabilityOverview,
} from '../../types';

interface DeliveryFlowIntelligenceProps {
  data: DashboardData;
  customerOverview: ManagerCustomerOverview | null;
  stationOverview: StationReliabilityOverview | null;
  onRefresh: () => Promise<void>;
  onViewRoute: (vehicleCode?: string | null) => void;
}

function formatTime(date: Date): string {
  return date.toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

export const DeliveryFlowIntelligence: React.FC<DeliveryFlowIntelligenceProps> = ({
  data,
  customerOverview,
  stationOverview,
  onRefresh,
  onViewRoute,
}) => {
  const [refreshing, setRefreshing] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<string>(() => formatTime(new Date()));

  const handleRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await onRefresh();
      setLastUpdated(formatTime(new Date()));
    } finally {
      window.setTimeout(() => setRefreshing(false), 320);
    }
  };

  // Derive stage counts honestly from live backend orders (not mutually exclusive when orders span both tables)
  const flowCounts = useMemo(() => {
    const fleetTotal = data.orders.length;
    const custTotal = customerOverview?.stats.total || 0;
    const ordersCount = fleetTotal + custTotal;

    const fleetInTransit = data.orders.filter(
      (o) =>
        o.lifecycle === 'Out for Delivery' ||
        o.lifecycle === 'On Delivery' ||
        o.lifecycle === 'Assigned' ||
        o.status === 'Out for Delivery' ||
        o.status === 'Assigned'
    ).length;
    const custInTransit =
      (customerOverview?.stats.assigned || 0) + (customerOverview?.stats.active || 0);
    const inTransitCount = fleetInTransit + custInTransit;

    const fleetDelivered = data.orders.filter(
      (o) => o.lifecycle === 'Delivered' || o.status === 'Delivered'
    ).length;
    const custDelivered = customerOverview?.stats.delivered || 0;
    const deliveredCount = fleetDelivered + custDelivered;

    // On-time performance derived from deadline_feasible groups when available, with honest demo fallback
    const groupsWithDeadline = data.groups.filter(
      (g) => typeof g.deadline_feasible === 'boolean'
    );
    const onTimeIsSimulated = groupsWithDeadline.length === 0;
    const onTimePct = onTimeIsSimulated
      ? 92
      : Math.round(
          (groupsWithDeadline.filter((g) => g.deadline_feasible).length /
            groupsWithDeadline.length) *
            100
        );

    return {
      ordersCount,
      inTransitCount,
      deliveredCount,
      onTimePct,
      onTimeIsSimulated,
    };
  }, [data, customerOverview]);

  // Surface a real active station/fleet bottleneck if present, otherwise show the clearly labelled simulated Sitabuldi notice
  const bottleneck = useMemo(() => {
    const faultyStation = stationOverview?.stations.find(
      (s) => s.reliability_status === 'REPORTED_FAULTY'
    );
    if (faultyStation) {
      return {
        location: `Faulty charger near ${faultyStation.station_name}`,
        delay: `Est. +${Math.max(10, faultyStation.estimated_wait_min || 12)} minutes`,
        detail: faultyStation.status_reason || 'Backup charger rerouting recommended.',
        vehicleCode: faultyStation.affected_vehicles[0] || null,
        isSimulatedDemo: false,
      };
    }

    const activeEv = data.vehicles.find(
      (v) => v.status === 'On Delivery' || v.status === 'Assigned'
    );
    return {
      location: 'High traffic near Sitabuldi.',
      delay: 'Approximately 12 minutes.',
      detail: 'Simulated corridor congestion notice for demo preview.',
      vehicleCode: activeEv?.code || null,
      isSimulatedDemo: true,
    };
  }, [stationOverview, data.vehicles]);

  // Circular progress ring geometry
  const radius = 52;
  const circumference = 2 * Math.PI * radius;
  const clampedPct = Math.max(0, Math.min(100, flowCounts.onTimePct));
  const strokeDashoffset = circumference * (1 - clampedPct / 100);

  return (
    <section className="rounded-2xl border border-[#E8DFD1] bg-[#F7F3EB] p-5 sm:p-6 shadow-[0_1px_2px_rgba(36,37,34,0.03),0_8px_24px_-16px_rgba(36,37,34,0.08)] space-y-5">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#E8DFD1] bg-[#FFF9F0] text-[#D97736]">
            <Activity className="h-[18px] w-[18px]" />
          </span>
          <div className="min-w-0">
            <h3 className="truncate text-lg font-bold tracking-tight text-[#242522]">
              Delivery Flow &amp; Bottleneck Intelligence
            </h3>
            <p className="text-xs text-[#77746D]">
              Order pipeline progress, on-time performance, and congestion alerts · Nagpur hub
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#CBE0D2] bg-[#EFF6F1] px-2.5 py-1 text-[10.5px] font-semibold uppercase tracking-wider text-[#477A5B]">
            <span className="h-1.5 w-1.5 rounded-full bg-[#477A5B]" />
            Live · Demo Data
          </span>
          <span className="text-[11px] font-medium text-[#77746D] tabular-nums">
            Updated {lastUpdated}
          </span>
          <button
            type="button"
            onClick={handleRefresh}
            disabled={refreshing}
            aria-label="Refresh delivery flow"
            title="Refresh delivery flow"
            className="inline-flex h-8 w-8 items-center justify-center rounded-xl border border-[#E8DFD1] bg-[#FFF9F0] text-[#242522] transition hover:border-[#D97736]/50 hover:text-[#D97736] disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Three Balanced Internal Panels */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* PANEL 1 — On-Time Delivery Performance */}
        <div className="flex flex-col justify-between rounded-2xl border border-[#E8DFD1] bg-[#FFF9F0] p-5 lg:col-span-3">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-[#77746D]">
              On-Time Performance
            </h4>
            {flowCounts.onTimeIsSimulated && (
              <span className="rounded-full border border-[#E8DFD1] bg-[#F7F3EB] px-2 py-0.5 text-[10px] font-medium text-[#77746D]">
                Demo
              </span>
            )}
          </div>

          <div className="my-4 flex flex-col items-center justify-center">
            <div className="relative h-[132px] w-[132px]">
              <svg viewBox="0 0 128 128" className="h-full w-full -rotate-90">
                <circle
                  cx="64"
                  cy="64"
                  r={radius}
                  fill="none"
                  stroke="#E8DFD1"
                  strokeWidth="10"
                />
                <circle
                  cx="64"
                  cy="64"
                  r={radius}
                  fill="none"
                  stroke="#D97736"
                  strokeWidth="10"
                  strokeLinecap="round"
                  strokeDasharray={circumference}
                  strokeDashoffset={strokeDashoffset}
                  className="transition-all duration-500 ease-out"
                />
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                <span className="text-[28px] font-bold tracking-tight text-[#242522] tabular-nums leading-none">
                  {clampedPct}%
                </span>
                <span className="mt-1 text-[10.5px] font-medium text-[#77746D]">
                  On-Time
                </span>
              </div>
            </div>
            <div className="mt-2 text-center text-xs font-semibold text-[#242522]">
              On-Time Deliveries
            </div>
          </div>

          <div className="flex items-center justify-center">
            <span className="inline-flex items-center gap-1 rounded-full bg-[#EFF6F1] px-2.5 py-1 text-[11px] font-semibold text-[#477A5B] tabular-nums">
              +4% vs yesterday
            </span>
          </div>
          <p className="mt-2 text-center text-[10px] text-[#77746D]">
            {flowCounts.onTimeIsSimulated
              ? 'Demo baseline metric (comparison is simulated)'
              : 'From current deadline feasibility · comparison simulated'}
          </p>
        </div>

        {/* PANEL 2 — Current Delivery Flow */}
        <div className="flex flex-col justify-between rounded-2xl border border-[#E8DFD1] bg-[#FFF9F0] p-5 lg:col-span-5">
          <div>
            <h4 className="text-xs font-semibold uppercase tracking-wider text-[#77746D]">
              Current Delivery Flow
            </h4>
            <p className="mt-1 text-xs text-[#77746D]">
              Active pipeline counts across fleet &amp; customer orders (stages are cumulative snapshots, not mutually exclusive totals).
            </p>
          </div>

          {/* Horizontal 3-Stage Connected Flow */}
          <div className="my-5 flex flex-col items-stretch gap-3 sm:flex-row sm:items-center sm:justify-between">
            {/* Stage 1: Orders */}
            <div className="flex flex-1 flex-col items-center rounded-xl border border-[#E8DFD1] bg-[#F7F3EB]/70 px-3 py-4 text-center transition hover:border-[#D97736]/40">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#D97736]/12 text-[#D97736]">
                <ClipboardList className="h-5 w-5" />
              </span>
              <span className="mt-2.5 text-[28px] font-bold text-[#242522] tabular-nums leading-none">
                {flowCounts.ordersCount}
              </span>
              <span className="mt-1 text-xs font-semibold text-[#242522]">Orders</span>
              <span className="mt-0.5 text-[10.5px] font-medium text-[#D97736]">
                Total tracked
              </span>
            </div>

            {/* Connector */}
            <div className="hidden sm:flex shrink-0 items-center text-[#C8BEB0]" aria-hidden="true">
              <span className="h-[1.5px] w-4 bg-[#E0D5C5]" />
              <ArrowRight className="h-3.5 w-3.5 -ml-0.5 text-[#D97736]" />
            </div>

            {/* Stage 2: In Transit */}
            <div className="flex flex-1 flex-col items-center rounded-xl border border-[#E8DFD1] bg-[#F7F3EB]/70 px-3 py-4 text-center transition hover:border-[#E9A23B]/50">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#E9A23B]/15 text-[#B9781A]">
                <Truck className="h-5 w-5" />
              </span>
              <span className="mt-2.5 text-[28px] font-bold text-[#242522] tabular-nums leading-none">
                {flowCounts.inTransitCount}
              </span>
              <span className="mt-1 text-xs font-semibold text-[#242522]">In Transit</span>
              <span className="mt-0.5 text-[10.5px] font-medium text-[#B9781A]">
                Assigned / Moving
              </span>
            </div>

            {/* Connector */}
            <div className="hidden sm:flex shrink-0 items-center text-[#C8BEB0]" aria-hidden="true">
              <span className="h-[1.5px] w-4 bg-[#E0D5C5]" />
              <ArrowRight className="h-3.5 w-3.5 -ml-0.5 text-[#477A5B]" />
            </div>

            {/* Stage 3: Delivered */}
            <div className="flex flex-1 flex-col items-center rounded-xl border border-[#E8DFD1] bg-[#F7F3EB]/70 px-3 py-4 text-center transition hover:border-[#477A5B]/45">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#477A5B]/12 text-[#477A5B]">
                <CheckCircle2 className="h-5 w-5" />
              </span>
              <span className="mt-2.5 text-[28px] font-bold text-[#242522] tabular-nums leading-none">
                {flowCounts.deliveredCount}
              </span>
              <span className="mt-1 text-xs font-semibold text-[#242522]">Delivered</span>
              <span className="mt-0.5 text-[10.5px] font-medium text-[#477A5B]">
                Completed
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E8DFD1] pt-3 text-[11px] text-[#77746D] tabular-nums">
            <span>
              {data.vehicles.filter((v) => v.status === 'On Delivery').length} EV(s) actively moving
            </span>
            <span className="font-medium text-[#477A5B]">
              {data.analytics.pending_orders + (customerOverview?.stats.pending_assignment || 0)} awaiting dispatch
            </span>
          </div>
        </div>

        {/* PANEL 3 — Delivery Bottleneck Detected */}
        <div className="flex flex-col justify-between rounded-2xl border border-[#E5C9B9] bg-[#FDF3EC] p-5 lg:col-span-4 space-y-4">
          <div className="space-y-2">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#C96A50]/15 text-[#C96A50]">
                  <MapPin className="h-4 w-4" />
                </span>
                <div>
                  <h4 className="text-sm font-bold text-[#242522] leading-tight">
                    Delivery Bottleneck Detected
                  </h4>
                  <span className="text-[10.5px] font-medium text-[#9A5844]">
                    {bottleneck.isSimulatedDemo ? 'Simulated demo alert' : 'Live station reliability alert'}
                  </span>
                </div>
              </div>
            </div>

            <div className="space-y-1 pt-1 text-xs text-[#242522]">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-[#77746D]">Location</span>
                <span className="text-right font-semibold">{bottleneck.location}</span>
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-[#77746D]">Estimated delay</span>
                <span className="text-right font-semibold text-[#C96A50] tabular-nums">
                  {bottleneck.delay}
                </span>
              </div>
            </div>
          </div>

          {/* Subtle Minimal Sitabuldi Mini-Map Schematic (no external calls, matches warm palette) */}
          <div className="relative overflow-hidden rounded-xl border border-[#E8DFD1] bg-[#F5EDE1]">
            <svg
              viewBox="0 0 320 96"
              fill="none"
              className="block h-[92px] w-full"
              aria-label="Simulated congestion preview near Sitabuldi, Nagpur"
            >
              {/* Soft city blocks */}
              <rect x="14" y="10" width="58" height="24" rx="4" fill="#EDE3D3" />
              <rect x="86" y="10" width="66" height="20" rx="4" fill="#EDE3D3" />
              <rect x="168" y="8" width="64" height="28" rx="4" fill="#EDE3D3" />
              <rect x="246" y="12" width="60" height="26" rx="4" fill="#EDE3D3" />
              <rect x="18" y="50" width="64" height="34" rx="4" fill="#EDE3D3" />
              <rect x="96" y="56" width="58" height="28" rx="4" fill="#EDE3D3" />
              <rect x="174" y="54" width="62" height="30" rx="4" fill="#EDE3D3" />
              <rect x="250" y="52" width="56" height="32" rx="4" fill="#EDE3D3" />

              {/* Arterial road grid */}
              <path d="M0 43H320" stroke="#FFF9F0" strokeWidth="6" />
              <path d="M78 0V96" stroke="#FFF9F0" strokeWidth="5" />
              <path d="M160 0V96" stroke="#FFF9F0" strokeWidth="5" />
              <path d="M238 0V96" stroke="#FFF9F0" strokeWidth="4" />

              {/* Highlighted route & congested Sitabuldi segment */}
              <path
                d="M28 43H120L160 43L202 43H286"
                stroke="#477A5B"
                strokeWidth="2.2"
                strokeDasharray="4 4"
              />
              <path
                d="M126 43H194"
                stroke="#C96A50"
                strokeWidth="4.5"
                strokeLinecap="round"
              />

              {/* Soft congestion radius */}
              <circle cx="160" cy="43" r="18" fill="#C96A50" fillOpacity="0.16" />
              <circle cx="160" cy="43" r="10" fill="#D97736" fillOpacity="0.22" />
              {/* Pin marker */}
              <circle cx="160" cy="43" r="5" fill="#C96A50" stroke="#FFF9F0" strokeWidth="2" />

              <text
                x="176"
                y="34"
                fill="#7B4332"
                fontSize="9"
                fontWeight="700"
                fontFamily="Inter, system-ui, sans-serif"
              >
                Sitabuldi
              </text>
              <text
                x="12"
                y="88"
                fill="#77746D"
                fontSize="8"
                fontFamily="Inter, system-ui, sans-serif"
              >
                Illustrative map preview · Nagpur
              </text>
            </svg>
          </div>

          <div className="flex items-center justify-between gap-2 pt-0.5">
            <span className="truncate text-[10.5px] text-[#77746D]">
              {bottleneck.isSimulatedDemo ? 'No live traffic API connected' : bottleneck.detail}
            </span>
            <button
              type="button"
              onClick={() => onViewRoute(bottleneck.vehicleCode)}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[#D97736] px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-[#C46629]"
            >
              View Route <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>
    </section>
  );
};
