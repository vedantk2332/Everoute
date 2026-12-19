import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Eye,
  Layers,
  LayoutDashboard,
  LogOut,
  Menu,
  PlugZap,
  Sparkles,
  Truck,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import { api } from '../api';
import { BatteryPanel } from '../components/BatteryPanel';
import { ChargingReliabilityView } from '../components/command/ChargingReliabilityView';
import { FleetStatusWorkspace } from '../components/command/FleetStatusWorkspace';
import { PerformanceAnalyticsView } from '../components/command/PerformanceAnalyticsView';
import { LiveOperationsDrawer, type DrawerSection } from '../components/LiveOperationsDrawer';
import { ManagerCustomerOrdersPanel } from '../components/ManagerCustomerOrdersPanel';
import { StatusBadge } from '../components/StatusBadge';
import { useAuth } from '../context/AuthContext';
import { useRealtime, type RealtimeMessage } from '../hooks/useRealtime';
import type {
  AppNotification,
  BackupPlanRecord,
  CommandAnalyticsResponse,
  DashboardData,
  ManagerCustomerOverview,
  StationReliabilityOverview,
  StationStatus,
} from '../types';
import { RiderDashboard } from './RiderDashboard';

type NavSection =
  | 'command'
  | 'orders'
  | 'fleet'
  | 'charging'
  | 'analytics';

interface PriorityAlertItem {
  id: string;
  severity: 'CRITICAL' | 'WARNING' | 'INFO';
  entity: string;
  title: string;
  impact: string;
  actionLabel: string;
  targetSection: NavSection;
}

const NAV_ITEMS: { id: NavSection; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'command', label: 'Command Centre', icon: LayoutDashboard },
  { id: 'orders', label: 'Orders & Deliveries', icon: Layers },
  { id: 'fleet', label: 'Fleet Management', icon: Truck },
  { id: 'charging', label: 'Charging Reliability', icon: PlugZap },
  { id: 'analytics', label: 'Performance Analytics', icon: BarChart3 },
];

export const ManagerDashboard: React.FC = () => {
  const { user, logout } = useAuth();

  const [section, setSection] = useState<NavSection>('command');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [data, setData] = useState<DashboardData | null>(null);
  const [customerOverview, setCustomerOverview] = useState<ManagerCustomerOverview | null>(null);
  const [stationOverview, setStationOverview] = useState<StationReliabilityOverview | null>(null);
  const [backupPlans, setBackupPlans] = useState<BackupPlanRecord[]>([]);
  const [cmdAnalytics, setCmdAnalytics] = useState<CommandAnalyticsResponse | null>(null);

  const [busy, setBusy] = useState(false);
  const [overridePick, setOverridePick] = useState<Record<string, string>>({});
  const [expandedMatrix, setExpandedMatrix] = useState<Record<string, boolean>>({});
  const [selectedEv, setSelectedEv] = useState<string | null>(null);
  const [selectedAlert, setSelectedAlert] = useState<PriorityAlertItem | null>(null);
  const [liveDrawerOpen, setLiveDrawerOpen] = useState(false);
  const [liveDrawerFocus, setLiveDrawerFocus] = useState<DrawerSection | null>(null);
  const [banner, setBanner] = useState<{ text: string; tone: 'ok' | 'warn' | 'err' } | null>(null);
  const [previewEv, setPreviewEv] = useState<string | null>(null);
  const pollInFlightRef = useRef(false);

  const openLiveDrawer = useCallback((focus?: DrawerSection) => {
    if (focus) setLiveDrawerFocus(focus);
    setLiveDrawerOpen(true);
  }, []);
  const closeLiveDrawer = useCallback(() => setLiveDrawerOpen(false), []);
  const clearLiveDrawerFocus = useCallback(() => setLiveDrawerFocus(null), []);

  const notify = useCallback((text: string, tone: 'ok' | 'warn' | 'err' = 'ok') => {
    setBanner({ text, tone });
    window.setTimeout(() => setBanner(null), 5000);
  }, []);

  const refresh = useCallback(async () => {
    try {
      const [d, c, st, bp, an] = await Promise.all([
        api.dashboard(),
        api.managerCustomerOrders().catch(() => null),
        api.commandStations().catch(() => null),
        api.commandBackupPlans().catch(() => null),
        api.commandAnalytics().catch(() => null),
      ]);
      setData(d);
      if (c) setCustomerOverview(c);
      if (st) setStationOverview(st);
      if (bp) setBackupPlans(bp.plans);
      if (an) setCmdAnalytics(an);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to sync fleet', 'err');
    }
  }, [notify]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  useEffect(() => {
    const ms = data?.simulation.running ? Math.round((data.simulation.tick_interval_seconds || 1.6) * 1000) : 4500;
    const id = window.setInterval(async () => {
      if (pollInFlightRef.current) return;
      pollInFlightRef.current = true;
      try {
        if (data?.simulation.running) setData((await api.simStep(true)).dashboard);
        else await refresh();
      } catch {
        // silent retry
      } finally {
        pollInFlightRef.current = false;
      }
    }, ms);
    return () => window.clearInterval(id);
  }, [data?.simulation.running, data?.simulation.tick_interval_seconds, refresh]);

  const handleManagerWs = useCallback(
    (msg: RealtimeMessage) => {
      if (msg.event === 'notification') {
        const n = msg.data as AppNotification;
        notify(`${n.title}: ${n.message}`, n.level === 'error' ? 'err' : n.level === 'warning' ? 'warn' : 'ok');
        refresh();
      } else if (msg.event === 'rider_location') {
        const d = msg.data;
        if (d.vehicle_code) {
          setData((prev) => {
            if (!prev) return prev;
            return {
              ...prev,
              vehicles: prev.vehicles.map((v) =>
                v.code !== d.vehicle_code
                  ? v
                  : {
                      ...v,
                      progress_percent: d.progress_percent ?? v.progress_percent,
                      remaining_distance_km: d.remaining_distance_km ?? v.remaining_distance_km,
                      current_battery_percent: typeof d.battery_percent === 'number' ? d.battery_percent : v.current_battery_percent,
                      current_location: {
                        ...v.current_location,
                        lat: d.lat ?? v.current_location.lat,
                        lng: d.lng ?? v.current_location.lng,
                      },
                    }
              ),
            };
          });
        }
        api.managerCustomerOrders().then(setCustomerOverview).catch(() => {});
      } else if (msg.event === 'ecosystem_update') {
        api.managerCustomerOrders().then(setCustomerOverview).catch(() => {});
        refresh();
      }
    },
    [notify, refresh]
  );

  useRealtime(handleManagerWs, Boolean(user));

  const act = async (fn: () => Promise<{ message?: string; dashboard?: DashboardData | null }>, tone: 'ok' | 'warn' = 'ok') => {
    setBusy(true);
    try {
      const res = await fn();
      if (res.dashboard) setData(res.dashboard);
      await refresh();
      if (res.message) notify(res.message, tone);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Action failed', 'err');
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  // Build real, live-derived Priority Alerts
  const priorityAlerts: PriorityAlertItem[] = useMemo(() => {
    const list: PriorityAlertItem[] = [];
    if (!data) return list;

    (stationOverview?.stations || [])
      .filter((s) => s.reliability_status === 'REPORTED_FAULTY')
      .forEach((s) => {
        list.push({
          id: `st-fault-${s.station_code}`,
          severity: 'CRITICAL',
          entity: s.station_code,
          title: `${s.station_name} reported faulty`,
          impact: s.status_reason,
          actionLabel: 'Inspect & Replan',
          targetSection: 'charging',
        });
      });

    data.vehicles
      .filter((v) => v.low_battery_warning)
      .forEach((v) => {
        list.push({
          id: `ev-low-${v.code}`,
          severity: 'CRITICAL',
          entity: v.code,
          title: `EV ${v.code} battery at ${v.current_battery_percent.toFixed(1)}%`,
          impact: 'Below 20% safety floor — blocked from dispatch until recharged.',
          actionLabel: 'Manage Charging',
          targetSection: 'fleet',
        });
      });

    backupPlans
      .filter((p) => p.status === 'PENDING_APPROVAL')
      .forEach((p) => {
        list.push({
          id: `bp-${p.id}`,
          severity: 'WARNING',
          entity: p.vehicle_code,
          title: `Backup plan ready: ${p.original_station_code} → ${p.alternative_station_code || 'NONE'}`,
          impact: `+${p.extra_distance_km} km, est. +${p.estimated_delay_min} min waiting for manager approval.`,
          actionLabel: 'Review Plan',
          targetSection: 'charging',
        });
      });

    if (customerOverview && customerOverview.stats.pending_assignment > 0) {
      list.push({
        id: 'cust-pending',
        severity: 'WARNING',
        entity: `${customerOverview.stats.pending_assignment} Order(s)`,
        title: 'Customer order awaiting eligible EV rider',
        impact: 'No currently online rider satisfies battery reserve and availability.',
        actionLabel: 'Open Orders',
        targetSection: 'orders',
      });
    }

    (stationOverview?.stations || [])
      .filter((s) => s.reliability_status === 'UNKNOWN_STATUS')
      .forEach((s) => {
        list.push({
          id: `st-unk-${s.station_code}`,
          severity: 'INFO',
          entity: s.station_code,
          title: `${s.station_name} status unknown`,
          impact: `Last verified ${s.last_verified_ago} — verify before high-risk dispatch.`,
          actionLabel: 'Verify Station',
          targetSection: 'charging',
        });
      });

    return list;
  }, [data, stationOverview, backupPlans, customerOverview]);

  if (previewEv) {
    return (
      <RiderDashboard
        previewVehicleCode={previewEv}
        onBackToManager={() => {
          setPreviewEv(null);
          refresh();
        }}
      />
    );
  }

  if (!data) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#0b1220] text-sm font-medium text-cyan-300">
        Loading Everoute Command Centre…
      </div>
    );
  }

  const unassignedGroups = data.groups.filter((g) => !g.vehicle_code);
  const activeDeliveriesCount =
    data.vehicles.filter((v) => v.status === 'On Delivery').length + (customerOverview?.stats.active || 0);
  const pendingOrdersCount = data.analytics.pending_orders + (customerOverview?.stats.pending_assignment || 0);
  const availableRidersCount = data.riders.filter((r) => r.availability === 'Available').length;
  const criticalCount = priorityAlerts.filter((a) => a.severity === 'CRITICAL').length;
  const currentTitle = NAV_ITEMS.find((n) => n.id === section)?.label || 'Command Centre';
  const pendingCustBadge = customerOverview
    ? customerOverview.stats.pending_assignment + customerOverview.stats.assigned + customerOverview.stats.active
    : 0;
  const pendingBackupCount = backupPlans.filter((p) => p.status === 'PENDING_APPROVAL').length;

  return (
    <div className="flex min-h-screen bg-[#f4f6f8] text-slate-900">
      {/* Live Toast */}
      {banner && (
        <div
          className={`fixed bottom-5 left-5 z-[80] max-w-md rounded-xl border px-4 py-3 text-xs font-semibold shadow-xl ${
            banner.tone === 'ok'
              ? 'border-emerald-200 bg-white text-emerald-800'
              : banner.tone === 'warn'
              ? 'border-amber-200 bg-amber-50 text-amber-900'
              : 'border-rose-300 bg-rose-50 text-rose-800'
          }`}
        >
          {banner.text}
        </div>
      )}

      {/* Alert Detail Modal */}
      {selectedAlert && (
        <div className="fixed inset-0 z-[75] flex items-center justify-center bg-slate-950/40 p-4 backdrop-blur-[2px]" onClick={() => setSelectedAlert(null)}>
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-2xl space-y-3" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-2">
              <div>
                <span className={`rounded px-2 py-0.5 text-[10px] font-bold ${
                  selectedAlert.severity === 'CRITICAL' ? 'bg-rose-100 text-rose-700'
                  : selectedAlert.severity === 'WARNING' ? 'bg-amber-100 text-amber-800'
                  : 'bg-cyan-100 text-cyan-800'
                }`}>
                  {selectedAlert.severity} · {selectedAlert.entity}
                </span>
                <h3 className="mt-2 text-sm font-bold text-slate-900">{selectedAlert.title}</h3>
              </div>
              <button type="button" onClick={() => setSelectedAlert(null)} className="rounded p-1 text-slate-400 hover:bg-slate-100">
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs leading-relaxed text-slate-600">{selectedAlert.impact}</p>
            <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
              <button type="button" onClick={() => setSelectedAlert(null)} className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50">
                Close
              </button>
              <button
                type="button"
                onClick={() => {
                  setSection(selectedAlert.targetSection);
                  setSelectedAlert(null);
                }}
                className="rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-slate-800"
              >
                {selectedAlert.actionLabel}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Desktop Left Vertical Sidebar (Deep Navy / Charcoal) */}
      <aside
        className={`hidden shrink-0 flex-col border-r border-slate-800 bg-[#0b1220] text-slate-300 transition-all duration-200 lg:flex ${
          sidebarCollapsed ? 'w-[72px]' : 'w-[244px]'
        }`}
      >
        <div className="flex h-16 items-center justify-between border-b border-white/10 px-4">
          {!sidebarCollapsed && (
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-500 text-slate-950 font-black">
                <Zap className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <div className="text-sm font-extrabold tracking-wide text-white leading-none">EVERROUTE</div>
                <div className="mt-0.5 truncate text-[9px] font-medium uppercase tracking-widest text-cyan-400">
                  Command Centre
                </div>
              </div>
            </div>
          )}
          <button
            type="button"
            onClick={() => setSidebarCollapsed((v) => !v)}
            aria-label="Toggle sidebar"
            className="flex h-7 w-7 items-center justify-center rounded-md border border-white/10 bg-white/5 text-slate-400 hover:bg-white/10 hover:text-white"
          >
            {sidebarCollapsed ? <ChevronRight className="h-3.5 w-3.5" /> : <ChevronLeft className="h-3.5 w-3.5" />}
          </button>
        </div>

        <nav className="flex-1 space-y-1 p-3">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            const badge =
              item.id === 'orders'
                ? pendingCustBadge
                : item.id === 'charging'
                ? (stationOverview?.summary.reported_faulty || 0) + pendingBackupCount
                : 0;

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                title={sidebarCollapsed ? item.label : undefined}
                className={`flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-xs font-medium transition ${
                  active
                    ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-inset ring-emerald-500/30'
                    : 'text-slate-400 hover:bg-white/5 hover:text-white'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-emerald-400' : 'text-slate-500'}`} />
                  {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                </span>
                {!sidebarCollapsed && badge > 0 && (
                  <span className="rounded bg-cyan-500/20 px-1.5 py-0.5 text-[9.5px] font-bold text-cyan-300 tabular-nums">
                    {badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="border-t border-white/10 p-3">
          {!sidebarCollapsed && (
            <button
              type="button"
              onClick={() => setPreviewEv('E3')}
              className="mb-2 flex w-full items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-white/5 py-2 text-[11px] font-semibold text-slate-200 hover:bg-white/10"
            >
              <Eye className="h-3.5 w-3.5 text-cyan-400" /> Preview Rider View
            </button>
          )}
          <button
            type="button"
            onClick={logout}
            title="Sign out"
            className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-white/10 py-2 text-[11px] font-semibold text-slate-400 hover:border-rose-400/40 hover:bg-rose-500/10 hover:text-rose-200"
          >
            <LogOut className="h-3.5 w-3.5" />
            {!sidebarCollapsed && 'Sign out'}
          </button>
        </div>
      </aside>

      {/* Mobile Sidebar Overlay */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-[70] flex lg:hidden">
          <div className="fixed inset-0 bg-slate-950/50" onClick={() => setMobileNavOpen(false)} />
          <div className="relative z-10 flex w-64 flex-col bg-[#0b1220] p-4 text-slate-200">
            <div className="mb-5 flex items-center justify-between">
              <span className="text-sm font-extrabold tracking-wide text-white">EVERROUTE</span>
              <button type="button" onClick={() => setMobileNavOpen(false)} className="text-slate-400 hover:text-white">
                <X className="h-4 w-4" />
              </button>
            </div>
            <nav className="space-y-1 flex-1">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setSection(item.id);
                      setMobileNavOpen(false);
                    }}
                    className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-xs font-medium ${
                      section === item.id ? 'bg-emerald-500/20 text-emerald-300' : 'text-slate-400 hover:bg-white/5 hover:text-white'
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                    {item.label}
                  </button>
                );
              })}
            </nav>
            <button type="button" onClick={logout} className="mt-4 flex items-center justify-center gap-1.5 rounded-lg border border-white/10 py-2 text-xs text-slate-300">
              <LogOut className="h-3.5 w-3.5" /> Sign out
            </button>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Compact Top Command Header */}
        <header className="sticky top-0 z-30 flex h-16 shrink-0 items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 lg:hidden"
              aria-label="Open menu"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="min-w-0">
              <h1 className="truncate text-sm font-bold tracking-tight text-slate-900 sm:text-base">
                {currentTitle}
              </h1>
              <p className="hidden text-[10.5px] text-slate-500 sm:block">
                Intelligent EV Fleet Command Centre · Nagpur Hub
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2 sm:gap-3">
            <span
              className={`hidden sm:inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[10.5px] font-semibold ${
                criticalCount > 0
                  ? 'border-rose-200 bg-rose-50 text-rose-700'
                  : 'border-emerald-200 bg-emerald-50 text-emerald-700'
              }`}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${criticalCount > 0 ? 'bg-rose-500' : 'bg-emerald-500'} animate-pulse-soft`} />
              {criticalCount > 0 ? `${criticalCount} Critical Alert${criticalCount === 1 ? '' : 's'}` : 'Systems Nominal'}
            </span>

            <span className="hidden md:inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2 py-1 text-[10px] font-semibold text-amber-800">
              Simulated Demo Environment
            </span>

            <div className="hidden h-6 w-px bg-slate-200 sm:block" />

            <div className="hidden text-right sm:block">
              <div className="text-xs font-semibold text-slate-900 leading-tight">{user?.name}</div>
              <div className="text-[10px] text-slate-500">Fleet Manager</div>
            </div>

            <button
              type="button"
              onClick={logout}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 px-2.5 text-xs font-semibold text-slate-600 hover:border-rose-200 hover:text-rose-600"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          </div>
        </header>

        {/* Workspace Container */}
        <main className="mx-auto w-full max-w-[1440px] flex-1 space-y-5 p-4 sm:p-6 pb-16">
          {/* ── COMMAND CENTRE OVERVIEW (NO MAP — Intelligence Focus) ── */}
          {section === 'command' && (
            <>
              {/* Operational Overview Strip (varied visual hierarchy, NOT identical stat cards) */}
              <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
                <div className="grid grid-cols-2 divide-y divide-slate-100 sm:grid-cols-3 lg:grid-cols-6 lg:divide-x lg:divide-y-0">
                  <div className="p-4">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Total EVs</div>
                    <div className="mt-1 flex items-baseline gap-1.5">
                      <span className="text-2xl font-bold text-slate-900 tabular-nums">{data.vehicles.length}</span>
                      <span className="text-[10.5px] font-medium text-slate-400">E1–E5</span>
                    </div>
                  </div>
                  <div className="p-4 bg-slate-50/40">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-cyan-700">Active Deliveries</div>
                    <div className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">{activeDeliveriesCount}</div>
                  </div>
                  <div className="p-4">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Pending Orders</div>
                    <div className="mt-1 text-2xl font-bold text-amber-700 tabular-nums">{pendingOrdersCount}</div>
                  </div>
                  <div className="p-4">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Available Riders</div>
                    <div className="mt-1 text-2xl font-bold text-emerald-700 tabular-nums">
                      {availableRidersCount}<span className="text-sm font-medium text-slate-400">/{data.riders.length}</span>
                    </div>
                  </div>
                  <div className="p-4 bg-slate-50/40">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Verified Chargers</div>
                    <div className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">
                      {stationOverview?.summary.verified_usable ?? 0}
                      <span className="text-sm font-medium text-slate-400">/{stationOverview?.summary.total ?? 0}</span>
                    </div>
                  </div>
                  <div className={`p-4 ${criticalCount > 0 ? 'bg-rose-50/70' : ''}`}>
                    <div className={`text-[10px] font-semibold uppercase tracking-wider ${criticalCount > 0 ? 'text-rose-700' : 'text-slate-400'}`}>
                      Critical Alerts
                    </div>
                    <div className={`mt-1 text-2xl font-bold tabular-nums ${criticalCount > 0 ? 'text-rose-600' : 'text-emerald-700'}`}>
                      {criticalCount}
                    </div>
                  </div>
                </div>
              </section>

              {/* Visual Centrepiece: FLEET INTELLIGENCE Workspace (3 Coordinated Areas) */}
              <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-[#0b1220] px-5 py-3 text-white">
                  <div className="flex items-center gap-2.5">
                    <Activity className="h-4 w-4 text-cyan-400" />
                    <h2 className="text-xs font-bold uppercase tracking-[0.16em]">Fleet Intelligence</h2>
                    <span className="rounded bg-white/10 px-2 py-0.5 text-[9.5px] font-medium text-slate-300">
                      Rule-Based Decision Support
                    </span>
                  </div>
                  <div className="text-[10.5px] text-slate-300 tabular-nums">
                    <span>Sim Step {data.simulation.tick_count}</span>
                  </div>
                </div>

                <div className="grid grid-cols-1 divide-y divide-slate-200 lg:grid-cols-12 lg:divide-x lg:divide-y-0">
                  {/* AREA 1: PRIORITY ALERTS */}
                  <div className="p-5 lg:col-span-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">Priority Alerts</h3>
                      <span className="text-[11px] font-bold text-slate-700 tabular-nums">{priorityAlerts.length}</span>
                    </div>
                    <div className="space-y-2 max-h-[310px] overflow-y-auto drawer-scroll">
                      {priorityAlerts.length === 0 ? (
                        <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-xs text-emerald-800">
                          <CheckCircle2 className="mr-1.5 inline h-4 w-4" />
                          No active fleet or charging alerts.
                        </div>
                      ) : (
                        priorityAlerts.map((a) => (
                          <button
                            key={a.id}
                            type="button"
                            onClick={() => setSelectedAlert(a)}
                            className={`w-full rounded-lg border p-3 text-left transition hover:shadow-sm ${
                              a.severity === 'CRITICAL'
                                ? 'border-rose-200 bg-rose-50/50 hover:border-rose-300'
                                : a.severity === 'WARNING'
                                ? 'border-amber-200 bg-amber-50/50 hover:border-amber-300'
                                : 'border-cyan-200 bg-cyan-50/40 hover:border-cyan-300'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className={`text-[9.5px] font-extrabold uppercase tracking-wider ${
                                a.severity === 'CRITICAL' ? 'text-rose-700'
                                : a.severity === 'WARNING' ? 'text-amber-800'
                                : 'text-cyan-800'
                              }`}>
                                {a.severity} · {a.entity}
                              </span>
                              <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
                            </div>
                            <div className="mt-1 text-xs font-bold text-slate-900">{a.title}</div>
                            <div className="mt-0.5 line-clamp-2 text-[10.5px] text-slate-600">{a.impact}</div>
                          </button>
                        ))
                      )}
                    </div>
                  </div>

                  {/* AREA 2: CLEAN ACTIVE FLEET SNAPSHOT */}
                  <div className="p-5 lg:col-span-5 space-y-3 bg-slate-50/30">
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">Active Fleet Snapshot</h3>
                      <span className="text-[11px] text-slate-400 tabular-nums">{data.vehicles.length} EVs</span>
                    </div>
                    <div className="divide-y divide-slate-100 rounded-lg border border-slate-200/80 bg-white">
                      {data.vehicles.slice(0, 4).map((v) => (
                        <button
                          key={v.code}
                          type="button"
                          onClick={() => setSelectedEv(v.code)}
                          className={`flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left transition hover:bg-slate-50 ${
                            selectedEv === v.code ? 'bg-slate-50' : ''
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span
                              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[10px] font-bold text-white"
                              style={{ backgroundColor: v.route_color }}
                            >
                              {v.code}
                            </span>
                            <div className="min-w-0">
                              <div className="truncate text-xs font-semibold text-slate-900">{v.rider_name}</div>
                              <div className="truncate text-[10.5px] text-slate-500">
                                {v.group_id ? `${v.group_id} · ${v.progress_percent.toFixed(0)}%` : v.status}
                              </div>
                            </div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <div className="h-1.5 w-12 overflow-hidden rounded-full bg-slate-100">
                              <div
                                className={`h-full rounded-full ${v.low_battery_warning ? 'bg-rose-500' : 'bg-emerald-500'}`}
                                style={{ width: `${Math.max(4, Math.min(100, v.current_battery_percent))}%` }}
                              />
                            </div>
                            <span className={`w-9 text-right text-xs font-semibold tabular-nums ${v.low_battery_warning ? 'text-rose-600' : 'text-slate-700'}`}>
                              {v.current_battery_percent.toFixed(0)}%
                            </span>
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* AREA 3: CHARGING RELIABILITY (Clean Aligned Rows) */}
                  <div className="p-5 lg:col-span-3 space-y-3">
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">Charging Reliability</h3>
                      <button type="button" onClick={() => setSection('charging')} className="text-[11px] font-medium text-slate-600 hover:text-slate-900">
                        Details →
                      </button>
                    </div>
                    {stationOverview ? (
                      <div className="divide-y divide-slate-100 text-xs">
                        <div className="flex items-center justify-between py-2">
                          <span className="inline-flex items-center gap-2 text-slate-600">
                            <span className="h-2 w-2 rounded-full bg-emerald-500" />
                            Verified Usable
                          </span>
                          <span className="font-semibold text-emerald-700 tabular-nums">{stationOverview.summary.verified_usable}</span>
                        </div>
                        <div className="flex items-center justify-between py-2">
                          <span className="inline-flex items-center gap-2 text-slate-600">
                            <span className="h-2 w-2 rounded-full bg-rose-500" />
                            Reported Faulty
                          </span>
                          <span className="font-semibold text-rose-700 tabular-nums">{stationOverview.summary.reported_faulty}</span>
                        </div>
                        <div className="flex items-center justify-between py-2">
                          <span className="inline-flex items-center gap-2 text-slate-600">
                            <span className="h-2 w-2 rounded-full bg-slate-400" />
                            Unknown Status
                          </span>
                          <span className="font-semibold text-slate-700 tabular-nums">{stationOverview.summary.unknown_status}</span>
                        </div>
                        <div className="flex items-center justify-between py-2">
                          <span className="text-slate-600">Requiring Verification</span>
                          <span className="font-semibold text-slate-900 tabular-nums">{stationOverview.summary.requiring_verification}</span>
                        </div>
                        <div className="flex items-center justify-between py-2">
                          <span className="text-slate-600">Affected EVs</span>
                          <span className={`font-semibold tabular-nums ${stationOverview.summary.affected_vehicles.length > 0 ? 'text-rose-700' : 'text-slate-700'}`}>
                            {stationOverview.summary.affected_vehicles.length > 0 ? stationOverview.summary.affected_vehicles.join(', ') : 'None'}
                          </span>
                        </div>
                      </div>
                    ) : (
                      <p className="text-xs text-slate-400">Loading station health…</p>
                    )}
                  </div>
                </div>
              </section>

              {/* Fleet Readiness Snapshot (Full Width — duplicate Operational Activity Timeline removed; lives in LIVE OPERATIONS!) */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-bold text-slate-900">Fleet Readiness Snapshot</h2>
                  <button type="button" onClick={() => setSection('fleet')} className="text-xs font-medium text-slate-600 hover:text-slate-900">
                    Open Full Fleet Workspace →
                  </button>
                </div>
                <FleetStatusWorkspace
                  vehicles={data.vehicles}
                  chargingSchedules={data.charging_schedules}
                  stations={stationOverview?.stations || []}
                  backupPlans={backupPlans}
                  busy={busy}
                  onCharge={(code) => act(() => api.chargeEv(code))}
                  onDrain={(code) => act(() => api.drainEv(code, 18), 'warn')}
                  onPreviewRider={(code) => setPreviewEv(code)}
                />
              </div>
            </>
          )}

          {/* ── ORDERS & DELIVERIES (Customer Portal Orders + Grouping + Decision Matrix) ── */}
          {section === 'orders' && (
            <div className="space-y-5">
              <ManagerCustomerOrdersPanel
                overview={customerOverview}
                busy={busy}
                onRetryPending={async () => {
                  setBusy(true);
                  try {
                    const res = await api.managerRetryPendingOrders();
                    setCustomerOverview(res.overview);
                    notify(`Retried pending customer orders — assigned ${res.assigned_count}.`, res.assigned_count > 0 ? 'ok' : 'warn');
                    await refresh();
                  } catch (err) {
                    notify(err instanceof Error ? err.message : 'Retry failed', 'err');
                  } finally {
                    setBusy(false);
                  }
                }}
                onGroupAllocate={async () => {
                  setBusy(true);
                  try {
                    const res = await api.managerGroupAllocateCustomerOrders();
                    setCustomerOverview(res.overview);
                    notify(res.message, 'ok');
                    await refresh();
                  } catch (err) {
                    notify(err instanceof Error ? err.message : 'Group & balance failed', 'err');
                  } finally {
                    setBusy(false);
                  }
                }}
                onResetDemo={async () => {
                  setBusy(true);
                  try {
                    const res = await api.managerResetCustomerDemo();
                    setCustomerOverview(res.overview);
                    notify(res.message, 'ok');
                    await refresh();
                  } catch (err) {
                    notify(err instanceof Error ? err.message : 'Reset failed', 'err');
                  } finally {
                    setBusy(false);
                  }
                }}
                onAssignOrder={async (orderCode, vehicleCode) => {
                  setBusy(true);
                  try {
                    const res = await api.managerAssignCustomerOrder(orderCode, vehicleCode);
                    setCustomerOverview(res.overview);
                    notify(res.message, 'ok');
                    await refresh();
                  } catch (err) {
                    notify(err instanceof Error ? err.message : 'Assign failed', 'err');
                  } finally {
                    setBusy(false);
                  }
                }}
                onGenerateRoute={async (orderCode) => {
                  setBusy(true);
                  try {
                    const res = await api.managerGenerateCustomerRoute(orderCode);
                    setCustomerOverview(res.overview);
                    notify(res.message, 'ok');
                    await refresh();
                  } catch (err) {
                    notify(err instanceof Error ? err.message : 'Route generation failed', 'err');
                  } finally {
                    setBusy(false);
                  }
                }}
                onReassignOrder={async (orderCode, vehicleCode) => {
                  setBusy(true);
                  try {
                    const res = await api.managerReassignCustomerOrder(orderCode, vehicleCode);
                    setCustomerOverview(res.overview);
                    notify(res.message, res.reassigned ? 'ok' : 'warn');
                    await refresh();
                  } catch (err) {
                    notify(err instanceof Error ? err.message : 'Reassign failed', 'err');
                  } finally {
                    setBusy(false);
                  }
                }}
              />

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-5 py-3.5">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Fleet Dispatch Groups &amp; Route Optimisation</h3>
                  <p className="text-xs text-slate-500">Group pending deliveries geographically and review per-EV decision matrices.</p>
                </div>
                <div className="flex gap-2">
                  <button disabled={busy} onClick={() => act(() => api.groupOrders())} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
                    <Layers className="h-3.5 w-3.5 text-cyan-600" /> Group Nearby
                  </button>
                  <button disabled={busy} onClick={() => act(() => api.autoDispatch())} className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50">
                    <Sparkles className="h-3.5 w-3.5" /> Auto-Dispatch
                  </button>
                </div>
              </div>

              {unassignedGroups.length > 0 && (
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  {unassignedGroups.map((g) => (
                    <div key={g.group_id} className="rounded-xl border border-slate-200 border-l-4 border-l-cyan-500 bg-white p-4 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-bold text-slate-900">{g.group_id} · {g.zones.join(' → ')}</span>
                        <span className="text-xs font-semibold text-slate-500 tabular-nums">{g.total_boxes} boxes · {g.round_trip_distance_km ?? g.total_distance_km} km RT</span>
                      </div>
                      <p className="text-xs text-slate-600">{g.explanation}</p>
                      <div className="flex items-center gap-2 pt-1">
                        <select value={overridePick[g.group_id] || ''} onChange={(e) => setOverridePick((p) => ({ ...p, [g.group_id]: e.target.value }))} className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs">
                          <option value="">Auto (Best EV + Rider)</option>
                          {data.vehicles.map((v) => <option key={v.code} value={v.code}>Override: {v.code} ({v.current_battery_percent.toFixed(0)}%)</option>)}
                        </select>
                        <button disabled={busy} onClick={() => act(() => api.allocateGroup(g.group_id, overridePick[g.group_id] || undefined))} className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700">
                          Offer to Rider
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Existing Route Optimization & Decision Matrix */}
              <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-5 py-3.5">
                  <h3 className="text-sm font-bold text-slate-900">Route Optimisation &amp; Decision Matrix</h3>
                  <span className="rounded-md bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 tabular-nums">
                    Total Saved: {(data.analytics.total_distance_saved_km ?? 0).toFixed(2)} km ({data.analytics.route_reduction_pct ?? 0}%)
                  </span>
                </div>
                <div className="divide-y divide-slate-100">
                  {data.groups.map((g) => {
                    const hasMatrix = Boolean(g.decision_matrix && g.decision_matrix.length > 0);
                    const open = Boolean(expandedMatrix[g.group_id]);
                    return (
                      <div key={g.group_id} className="p-4 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-bold text-slate-900">{g.group_id}</span>
                            <span className="text-xs text-slate-600">{g.zones.join(' → ')}</span>
                            {g.vehicle_code ? (
                              <span className="rounded bg-slate-900 px-2 py-0.5 text-[10px] font-bold text-white">{g.vehicle_code} · {g.rider_name}</span>
                            ) : (
                              <span className="rounded bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">Pending</span>
                            )}
                          </div>
                          <div className="flex items-center gap-2 text-[11px] tabular-nums">
                            <span className="text-emerald-700 font-semibold">-{(g.distance_saved_km ?? 0).toFixed(2)} km ({g.reduction_pct ?? 0}%)</span>
                            {hasMatrix && (
                              <button
                                type="button"
                                onClick={() => setExpandedMatrix((m) => ({ ...m, [g.group_id]: !open }))}
                                className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50"
                              >
                                {open ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />} Matrix
                              </button>
                            )}
                          </div>
                        </div>
                        {hasMatrix && open && (
                          <div className="overflow-x-auto rounded-lg border border-slate-200 bg-slate-50/50">
                            <table className="w-full text-left text-[11px]">
                              <thead className="bg-slate-100 text-[10px] uppercase text-slate-500">
                                <tr>
                                  <th className="px-3 py-2">EV / Rider</th>
                                  <th className="px-3 py-2 text-right">SOC</th>
                                  <th className="px-3 py-2 text-center">Rider</th>
                                  <th className="px-3 py-2 text-center">Reserve</th>
                                  <th className="px-3 py-2">Outcome</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-200/70">
                                {g.decision_matrix!.map((row) => (
                                  <tr key={row.vehicle_code} className={row.selected ? 'bg-emerald-50/70' : row.passed ? 'bg-white' : 'bg-rose-50/40'}>
                                    <td className="px-3 py-2 font-bold text-slate-900">{row.vehicle_code} ({row.rider_name})</td>
                                    <td className="px-3 py-2 text-right tabular-nums">{row.current_soc_percent.toFixed(1)}%</td>
                                    <td className="px-3 py-2 text-center">{row.checks.rider_available ? <CheckCircle2 className="inline h-3.5 w-3.5 text-emerald-600" /> : <XCircle className="inline h-3.5 w-3.5 text-rose-500" />}</td>
                                    <td className="px-3 py-2 text-center">{row.checks.round_trip_reserve_ok ? <CheckCircle2 className="inline h-3.5 w-3.5 text-emerald-600" /> : <XCircle className="inline h-3.5 w-3.5 text-rose-500" />}</td>
                                    <td className="px-3 py-2">{row.selected ? <strong className="text-emerald-700">SELECTED</strong> : row.passed ? 'Eligible' : <span className="text-rose-700">{row.rejection_reasons.join('; ')}</span>}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>

              {/* Fleet Orders Table (no Sim POS reference) */}
              <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                <div className="border-b border-slate-100 px-5 py-3.5">
                  <h3 className="text-sm font-bold text-slate-900">Active &amp; Scheduled Fleet Orders</h3>
                  <p className="text-xs text-slate-500">Customer-created orders appear in the real-time panel above.</p>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-[10px] font-semibold uppercase text-slate-500">
                      <tr><th className="px-4 py-2.5">Order</th><th className="px-4 py-2.5">Area</th><th className="px-4 py-2.5">Group / Stop</th><th className="px-4 py-2.5">Status</th><th className="px-4 py-2.5">EV</th><th className="px-4 py-2.5">Boxes / km</th></tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {data.orders.map((o) => (
                        <tr key={o.delivery_id}>
                          <td className="px-4 py-2.5 font-bold text-slate-900">#{o.delivery_id}</td>
                          <td className="px-4 py-2.5 font-medium text-slate-800">{o.customer_zone}</td>
                          <td className="px-4 py-2.5 text-slate-600">{o.group_id ? `${o.group_id} · Stop ${o.sequence_index || 1}` : '—'}</td>
                          <td className="px-4 py-2.5"><StatusBadge status={o.lifecycle} /></td>
                          <td className="px-4 py-2.5 font-bold text-slate-800">{o.assigned_vehicle_code || '—'}</td>
                          <td className="px-4 py-2.5 text-slate-500 tabular-nums">{o.box_count} · {o.distance_from_shop_km} km</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>
          )}

          {/* ── FLEET MANAGEMENT ── */}
          {section === 'fleet' && (
            <div className="space-y-5">
              <FleetStatusWorkspace
                vehicles={data.vehicles}
                chargingSchedules={data.charging_schedules}
                stations={stationOverview?.stations || []}
                backupPlans={backupPlans}
                busy={busy}
                onCharge={(code) => act(() => api.chargeEv(code))}
                onDrain={(code) => act(() => api.drainEv(code, 18), 'warn')}
                onPreviewRider={(code) => setPreviewEv(code)}
              />
              <BatteryPanel vehicles={data.vehicles} model={data.battery_model} />
            </div>
          )}

          {/* ── CHARGING RELIABILITY ── */}
          {section === 'charging' && (
            <ChargingReliabilityView
              data={stationOverview}
              busy={busy}
              onUpdateStatus={async (code, payload) => {
                setBusy(true);
                try {
                  const res = await api.updateStationStatus(code, payload);
                  notify(
                    `${code} updated to ${payload.reliability_status.replace('_', ' ')}` +
                      (res.backup_plans_generated.length > 0 ? ` — ${res.backup_plans_generated.length} backup plan(s) generated!` : '.'),
                    payload.reliability_status === 'REPORTED_FAULTY' ? 'warn' : 'ok'
                  );
                  await refresh();
                } catch (err) {
                  notify(err instanceof Error ? err.message : 'Update failed', 'err');
                } finally {
                  setBusy(false);
                }
              }}
              onGenerateBackup={async (code) => {
                setBusy(true);
                try {
                  const res = await api.generateBackupPlans(code);
                  setBackupPlans(res.plans);
                  notify(`Generated ${res.generated.length} backup plan(s).`, 'ok');
                } catch (err) {
                  notify(err instanceof Error ? err.message : 'Backup scan failed', 'err');
                } finally {
                  setBusy(false);
                }
              }}
            />
          )}

          {/* ── PERFORMANCE ANALYTICS ── */}
          {section === 'analytics' && (
            <PerformanceAnalyticsView
              analytics={cmdAnalytics}
              dashboard={data}
              busy={busy}
              onSaveAssumptions={async (updates) => {
                await act(() => api.updateBusinessAssumptions(updates));
              }}
              onResetAssumptions={async () => {
                await act(() => api.resetBusinessAssumptions());
              }}
            />
          )}
        </main>
      </div>

      {/* Existing separate map lives cleanly in the persistent right-edge drawer (NO duplicate map on overview!) */}
      <LiveOperationsDrawer
        open={liveDrawerOpen}
        onOpen={openLiveDrawer}
        onClose={closeLiveDrawer}
        focusSection={liveDrawerFocus}
        onFocusHandled={clearLiveDrawerFocus}
        data={data}
        selectedVehicleCode={selectedEv}
        onSelectVehicle={setSelectedEv}
      />
    </div>
  );
};
