import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  BatteryCharging,
  Bell,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Eye,
  Layers,
  LayoutGrid,
  LogOut,
  MapPin,
  Menu,
  Route,
  Search,
  Sparkles,
  Truck,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import { api } from '../api';
import { BatteryPanel } from '../components/BatteryPanel';
import { ChargingReliabilityView } from '../components/command/ChargingReliabilityView';
import { DeliveryFlowIntelligence } from '../components/command/DeliveryFlowIntelligence';
import { FleetStatusWorkspace } from '../components/command/FleetStatusWorkspace';
import { PerformanceAnalyticsView } from '../components/command/PerformanceAnalyticsView';
import { RouteOptimizationView } from '../components/command/RouteOptimizationView';
import { FleetMap } from '../components/FleetMap';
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
  SimVehicle,
  SmartDispatchResponse,
  StationReliabilityOverview,
} from '../types';
import { RiderDashboard } from './RiderDashboard';

type NavSection =
  | 'overview'
  | 'tracking'
  | 'fleet'
  | 'routing'
  | 'charging'
  | 'analytics'
  | 'orders';

interface PriorityAlertItem {
  id: string;
  severity: 'CRITICAL' | 'WARNING' | 'INFO';
  entity: string;
  title: string;
  impact: string;
  actionLabel: string;
  targetSection: NavSection;
}

const WORKSPACE_NAV: {
  id: NavSection;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: 'overview', label: 'Overview', icon: LayoutGrid },
  { id: 'tracking', label: 'Live Tracking', icon: MapPin },
  { id: 'fleet', label: 'Fleet Management', icon: Truck },
  { id: 'routing', label: 'Route Optimization', icon: Route },
  { id: 'charging', label: 'Battery & Charging', icon: BatteryCharging },
];

const ADMIN_NAV: {
  id: NavSection;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: 'analytics', label: 'Analytics', icon: BarChart3 },
  { id: 'orders', label: 'Orders & Deliveries', icon: Layers },
];

const ALL_NAV = [...WORKSPACE_NAV, ...ADMIN_NAV];

function initialsFor(name?: string): string {
  if (!name) return 'FM';
  const parts = name.trim().split(/\s+/);
  return (parts[0]?.[0] || '') + (parts[1]?.[0] || parts[0]?.[1] || '');
}

function getVehicleLocationText(v: SimVehicle): string {
  if (v.current_location?.label) return v.current_location.label;
  if (v.current_location?.name) return v.current_location.name;
  if (v.current_location?.address) return v.current_location.address;
  if (v.destination?.label) return v.destination.label;
  return 'Sitabuldi Hub';
}

function getTrackingPill(v: SimVehicle, hasSlot: boolean): {
  label: 'On route' | 'Charging' | 'Needs attention' | 'Available';
  cls: string;
  dot: string;
} {
  if (v.low_battery_warning || v.status === 'Maintenance') {
    return { label: 'Needs attention', cls: 'bg-[#fbeae7] text-[#a63a2e]', dot: 'bg-[#c0483a]' };
  }
  if (v.status === 'Charging' || (hasSlot && v.status !== 'On Delivery' && v.status !== 'Assigned')) {
    return { label: 'Charging', cls: 'bg-[#fbf2dc] text-[#946b18]', dot: 'bg-[#c5962c]' };
  }
  if (v.status === 'On Delivery' || v.status === 'Assigned') {
    return { label: 'On route', cls: 'bg-[#e9f4ec] text-[#286643]', dot: 'bg-[#2f7d52]' };
  }
  return { label: 'Available', cls: 'bg-[#e9f4ec] text-[#286643]', dot: 'bg-[#2f7d52]' };
}

export const ManagerDashboard: React.FC = () => {
  const { user, logout } = useAuth();

  const [section, setSection] = useState<NavSection>('overview');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [globalSearch, setGlobalSearch] = useState('');
  const [trackingFilter, setTrackingFilter] = useState<'ALL' | 'On route' | 'Charging' | 'Needs attention' | 'Available'>('ALL');

  const [data, setData] = useState<DashboardData | null>(null);
  const [customerOverview, setCustomerOverview] = useState<ManagerCustomerOverview | null>(null);
  const [stationOverview, setStationOverview] = useState<StationReliabilityOverview | null>(null);
  const [backupPlans, setBackupPlans] = useState<BackupPlanRecord[]>([]);
  const [cmdAnalytics, setCmdAnalytics] = useState<CommandAnalyticsResponse | null>(null);
  const [dispatchEval, setDispatchEval] = useState<SmartDispatchResponse | null>(null);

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
  const searchInputRef = useRef<HTMLInputElement | null>(null);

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
      const [d, c, st, bp, an, dp] = await Promise.all([
        api.dashboard(),
        api.managerCustomerOrders().catch(() => null),
        api.commandStations().catch(() => null),
        api.commandBackupPlans().catch(() => null),
        api.commandAnalytics().catch(() => null),
        api.commandDispatch().catch(() => null),
      ]);
      setData(d);
      if (c) setCustomerOverview(c);
      if (st) setStationOverview(st);
      if (bp) setBackupPlans(bp.plans);
      if (an) setCmdAnalytics(an);
      if (dp) setDispatchEval(dp);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to sync fleet', 'err');
    }
  }, [notify]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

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
                      current_battery_percent:
                        typeof d.battery_percent === 'number' ? d.battery_percent : v.current_battery_percent,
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

  const act = async (
    fn: () => Promise<{ message?: string; dashboard?: DashboardData | null }>,
    tone: 'ok' | 'warn' = 'ok'
  ) => {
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

  // Live-derived priority alerts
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

  const trackingVehicles = useMemo(() => {
    if (!data) return [];
    const q = globalSearch.trim().toLowerCase();
    return data.vehicles
      .map((v) => {
        const hasSlot = data.charging_schedules.some(
          (s) => s.vehicle_code === v.code && (s.status === 'Scheduled' || s.status === 'Charging')
        );
        const pill = getTrackingPill(v, hasSlot);
        const loc = getVehicleLocationText(v);
        return { v, pill, loc };
      })
      .filter(({ v, pill, loc }) => {
        if (trackingFilter !== 'ALL' && pill.label !== trackingFilter) return false;
        if (!q) return true;
        return (
          v.code.toLowerCase().includes(q) ||
          v.rider_name.toLowerCase().includes(q) ||
          loc.toLowerCase().includes(q)
        );
      });
  }, [data, trackingFilter, globalSearch]);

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
      <div className="flex min-h-screen items-center justify-center bg-[#111d18] text-sm font-medium text-[#d8b35e]">
        Loading Everoute Fleet Workspace…
      </div>
    );
  }

  const totalVehicles = data.vehicles.length;
  const activeVehicles = data.vehicles.filter(
    (v) => v.status === 'On Delivery' || v.status === 'Assigned' || v.status === 'Available'
  ).length;
  const activePct = totalVehicles > 0 ? Math.round((activeVehicles / totalVehicles) * 100) : 0;
  const avgBattery =
    totalVehicles > 0
      ? Math.round(data.vehicles.reduce((sum, v) => sum + v.current_battery_percent, 0) / totalVehicles)
      : 0;
  const totalDistanceKm = Number(
    data.vehicles.reduce((sum, v) => sum + (v.distance_travelled_km || 0) + (v.total_distance_km || 0), 0).toFixed(1)
  );
  const distanceSavedKm = Number((data.analytics.total_distance_saved_km ?? 0).toFixed(1));
  const routeReductionPct = data.analytics.route_reduction_pct ?? 0;

  const unassignedGroups = data.groups.filter((g) => !g.vehicle_code);
  const currentTitle = ALL_NAV.find((n) => n.id === section)?.label || 'Overview';
  const pendingCustBadge = customerOverview
    ? customerOverview.stats.pending_assignment + customerOverview.stats.assigned + customerOverview.stats.active
    : 0;
  const unreadNotifCount = (customerOverview?.unread_count || 0) + priorityAlerts.filter((a) => a.severity === 'CRITICAL').length;
  const todayLabel = new Date().toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });

  const handleGlobalSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!globalSearch.trim()) return;
    if (section === 'overview' || section === 'analytics') {
      setSection('fleet');
    }
  };

  return (
    <div className="flex min-h-screen bg-[#f6f7f2] text-[#16201b]">
      {/* Live Toast */}
      {banner && (
        <div
          className={`fixed bottom-5 left-5 z-[80] max-w-md rounded-2xl border px-4 py-3 text-xs font-semibold shadow-xl ${
            banner.tone === 'ok'
              ? 'border-[#c5dfcc] bg-white text-[#286643]'
              : banner.tone === 'warn'
              ? 'border-[#ead9ab] bg-[#fbf7e9] text-[#856013]'
              : 'border-[#edc7c2] bg-[#fbeae7] text-[#8d3126]'
          }`}
        >
          {banner.text}
        </div>
      )}

      {/* Alert Detail Modal */}
      {selectedAlert && (
        <div
          className="fixed inset-0 z-[75] flex items-center justify-center bg-black/40 p-4 backdrop-blur-[2px]"
          onClick={() => setSelectedAlert(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-[#e5e7df] bg-white p-5 shadow-2xl space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                    selectedAlert.severity === 'CRITICAL'
                      ? 'bg-[#fbeae7] text-[#a63a2e]'
                      : selectedAlert.severity === 'WARNING'
                      ? 'bg-[#fbf2dc] text-[#946b18]'
                      : 'bg-[#e9f4ec] text-[#286643]'
                  }`}
                >
                  {selectedAlert.severity} · {selectedAlert.entity}
                </span>
                <h3 className="mt-2 text-sm font-bold text-[#16201b]">{selectedAlert.title}</h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedAlert(null)}
                className="rounded-lg p-1 text-[#7b8780] hover:bg-[#f2f4ee]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs leading-relaxed text-[#5d6a63]">{selectedAlert.impact}</p>
            <div className="flex justify-end gap-2 border-t border-[#eceee7] pt-3">
              <button
                type="button"
                onClick={() => setSelectedAlert(null)}
                className="rounded-xl border border-[#e5e7df] px-3 py-1.5 text-xs font-semibold text-[#4f5d56] hover:bg-[#f6f7f2]"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => {
                  setSection(selectedAlert.targetSection);
                  setSelectedAlert(null);
                }}
                className="rounded-xl bg-[#14211b] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#1e3229]"
              >
                {selectedAlert.actionLabel}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── DARK FOREST-GREEN LEFT SIDEBAR (Exact Reference Aesthetic) ── */}
      <aside className="hidden w-[240px] shrink-0 flex-col bg-[#111d18] text-[#cdd6d0] lg:flex">
        {/* Brand Wordmark */}
        <div className="flex h-[74px] items-center gap-3 px-5">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#d8b35e] text-[#111d18] shadow-sm">
            <Zap className="h-5 w-5 fill-[#111d18]/20 stroke-[2.5]" />
          </span>
          <span className="text-[19px] font-extrabold tracking-tight text-white">
            EVEROUTE<span className="text-[#d8b35e]">.</span>
          </span>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 pb-4 space-y-6">
          {/* WORKSPACE GROUP */}
          <div>
            <div className="px-3 pb-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-[#7c9186]">
              Workspace
            </div>
            <div className="space-y-0.5">
              {WORKSPACE_NAV.map((item) => {
                const Icon = item.icon;
                const active = section === item.id;
                const liveCount =
                  item.id === 'charging'
                    ? (stationOverview?.summary.reported_faulty || 0) +
                      backupPlans.filter((p) => p.status === 'PENDING_APPROVAL').length
                    : 0;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSection(item.id)}
                    className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-[13px] font-medium transition ${
                      active
                        ? 'bg-[#253730] text-white'
                        : 'text-[#c2cdc6] hover:bg-white/[0.06] hover:text-white'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Icon
                        className={`h-[17px] w-[17px] shrink-0 ${
                          active ? 'text-[#d8b35e]' : 'text-[#8da096]'
                        }`}
                      />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {liveCount > 0 && (
                      <span className="rounded-full bg-[#d8b35e]/20 px-1.5 py-0.5 text-[10px] font-bold text-[#e2c26d] tabular-nums">
                        {liveCount}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* INSIGHTS & ADMIN GROUP */}
          <div>
            <div className="px-3 pb-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-[#7c9186]">
              Insights &amp; Admin
            </div>
            <div className="space-y-0.5">
              {ADMIN_NAV.map((item) => {
                const Icon = item.icon;
                const active = section === item.id;
                const liveCount = item.id === 'orders' ? pendingCustBadge : 0;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSection(item.id)}
                    className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-[13px] font-medium transition ${
                      active
                        ? 'bg-[#253730] text-white'
                        : 'text-[#c2cdc6] hover:bg-white/[0.06] hover:text-white'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Icon
                        className={`h-[17px] w-[17px] shrink-0 ${
                          active ? 'text-[#d8b35e]' : 'text-[#8da096]'
                        }`}
                      />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {liveCount > 0 && (
                      <span className="rounded-full bg-[#d8b35e]/20 px-1.5 py-0.5 text-[10px] font-bold text-[#e2c26d] tabular-nums">
                        {liveCount}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </nav>

        {/* Subtle Footer Actions */}
        <div className="border-t border-white/10 p-3 space-y-1.5">
          <button
            type="button"
            onClick={() => setPreviewEv('E3')}
            className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-white/[0.06] py-2 text-xs font-medium text-[#d5ded8] hover:bg-white/[0.1]"
          >
            <Eye className="h-3.5 w-3.5 text-[#d8b35e]" /> Preview Rider View
          </button>
          <button
            type="button"
            onClick={logout}
            className="flex w-full items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-medium text-[#8fa197] hover:bg-white/[0.06] hover:text-white"
          >
            <LogOut className="h-3.5 w-3.5" /> Sign out
          </button>
        </div>
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-[70] flex lg:hidden">
          <div className="fixed inset-0 bg-black/50" onClick={() => setMobileNavOpen(false)} />
          <div className="relative z-10 flex w-64 flex-col bg-[#111d18] p-4 text-[#cdd6d0]">
            <div className="mb-5 flex items-center justify-between">
              <span className="text-base font-extrabold tracking-tight text-white">
                EVEROUTE<span className="text-[#d8b35e]">.</span>
              </span>
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                className="text-[#8da096] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <nav className="flex-1 space-y-1 overflow-y-auto">
              {ALL_NAV.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setSection(item.id);
                      setMobileNavOpen(false);
                    }}
                    className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-xs font-medium ${
                      section === item.id ? 'bg-[#253730] text-white' : 'text-[#c2cdc6] hover:bg-white/5'
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                    {item.label}
                  </button>
                );
              })}
            </nav>
            <button
              type="button"
              onClick={logout}
              className="mt-4 flex items-center justify-center gap-1.5 rounded-xl border border-white/10 py-2 text-xs text-[#cdd6d0]"
            >
              <LogOut className="h-3.5 w-3.5" /> Sign out
            </button>
          </div>
        </div>
      )}

      {/* ── MAIN WORKSPACE COLUMN ── */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Clean Top Breadcrumb / Search / Profile Header */}
        <header className="sticky top-0 z-30 flex h-16 shrink-0 items-center justify-between gap-3 border-b border-[#e5e7df] bg-[#f6f7f2]/95 px-4 backdrop-blur sm:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#e5e7df] bg-white text-[#2a3630] lg:hidden"
              aria-label="Open menu"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="flex items-center gap-2 text-xs sm:text-[13px] min-w-0">
              <span className="text-[#7a867f] hidden sm:inline">Workspace</span>
              <span className="text-[#b0b8b2] hidden sm:inline">&rsaquo;</span>
              <span className="truncate font-semibold text-[#16201b]">{currentTitle}</span>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2.5 sm:gap-3">
            <form onSubmit={handleGlobalSearchSubmit} className="relative hidden md:block">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#7f8b84]" />
              <input
                ref={searchInputRef}
                type="text"
                value={globalSearch}
                onChange={(e) => setGlobalSearch(e.target.value)}
                placeholder="Search anything..."
                className="h-9 w-60 rounded-xl border border-[#e5e7df] bg-white pl-9 pr-14 text-xs text-[#16201b] placeholder:text-[#8b968f] focus:border-[#253730] focus:outline-none"
              />
              <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 rounded border border-[#e5e7df] bg-[#f6f7f2] px-1.5 py-0.5 text-[10px] font-medium text-[#707d76]">
                Ctrl K
              </span>
            </form>

            <button
              type="button"
              onClick={() => openLiveDrawer('activity')}
              aria-label="Notifications"
              className="relative flex h-9 w-9 items-center justify-center rounded-xl border border-[#e5e7df] bg-white text-[#34423b] hover:bg-[#fafbf8]"
            >
              <Bell className="h-4 w-4" />
              {unreadNotifCount > 0 && (
                <span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-[#c0483a] ring-2 ring-white" />
              )}
            </button>

            <button
              type="button"
              onClick={logout}
              title={`${user?.name || 'Manager'} · Click to sign out`}
              className="flex h-9 w-9 items-center justify-center rounded-full bg-[#e4ebe3] text-xs font-bold text-[#192b22] ring-1 ring-[#d3ddd2] hover:bg-[#d7e2d5]"
            >
              {initialsFor(user?.name)}
            </button>
          </div>
        </header>

        {/* Scrollable Content */}
        <main className="mx-auto w-full max-w-[1400px] flex-1 space-y-6 p-4 sm:p-8 pb-16">
          {/* ══════════════════ OVERVIEW (Reference Screenshot 1) ══════════════════ */}
          {section === 'overview' && (
            <>
              {/* Title Row */}
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div>
                  <h1 className="text-[30px] font-bold tracking-tight text-[#16201b] leading-tight">
                    Fleet overview
                  </h1>
                  <p className="mt-1 text-sm text-[#637069]">
                    Here&apos;s what&apos;s happening across your fleet today.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <div className="inline-flex h-10 items-center gap-2 rounded-xl border border-[#e5e7df] bg-white px-3.5 text-xs font-medium text-[#2d3933]">
                    <Calendar className="h-3.5 w-3.5 text-[#7c8881]" />
                    {todayLabel}
                  </div>
                </div>
              </div>

              {/* Dark Forest-Green Hero Banner */}
              <section className="relative overflow-hidden rounded-2xl bg-[#13241c] px-7 py-7 text-white sm:px-9 sm:py-8">
                {/* Subtle topographic wave & route lines */}
                <svg
                  className="pointer-events-none absolute inset-0 h-full w-full opacity-50"
                  viewBox="0 0 1200 240"
                  preserveAspectRatio="xMidYMid slice"
                  fill="none"
                >
                  <path
                    d="M420 230C560 150 680 210 830 120C960 40 1070 110 1220 20"
                    stroke="#335344"
                    strokeWidth="1.2"
                  />
                  <path
                    d="M360 250C510 120 670 190 850 90C990 10 1090 75 1230 5"
                    stroke="#284236"
                    strokeWidth="1.2"
                  />
                  <path
                    d="M520 245C650 180 760 220 900 140C1015 75 1100 130 1220 65"
                    stroke="#2b493b"
                    strokeWidth="1.2"
                  />
                  <path
                    d="M780 235L890 110L980 128L1085 28L1190 42"
                    stroke="#c9a552"
                    strokeWidth="1.6"
                    strokeOpacity="0.65"
                  />
                  <circle cx="890" cy="110" r="4.5" fill="#13241c" stroke="#d8b35e" strokeWidth="2" />
                  <circle cx="980" cy="128" r="4.5" fill="#13241c" stroke="#d8b35e" strokeWidth="2" />
                  <circle cx="1085" cy="28" r="5" fill="#13241c" stroke="#d8b35e" strokeWidth="2" />
                </svg>

                <div className="relative flex flex-wrap items-end justify-between gap-4">
                  <div className="max-w-xl space-y-2.5">
                    <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.16em] text-[#e0be69]">
                      <span className="h-1.5 w-1.5 rounded-full bg-[#e0be69]" />
                      Electric Fleet Intelligence
                    </div>
                    <h2 className="text-3xl font-bold tracking-tight sm:text-[36px] leading-tight">
                      Move smarter. <span className="text-[#e0be69]">Go further.</span>
                    </h2>
                    <p className="text-sm text-[#c7d3cc]">
                      Real-time visibility, smarter routes, and a more resilient Nagpur fleet.
                    </p>
                    <button
                      type="button"
                      onClick={() => setSection('tracking')}
                      className="mt-2 inline-flex items-center gap-1.5 pt-1 text-sm font-semibold text-[#e0be69] hover:text-[#edd18a]"
                    >
                      Explore live tracking <ArrowRight className="h-4 w-4" />
                    </button>
                  </div>

                  <div className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/[0.06] px-3.5 py-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-[#d5dfd9] backdrop-blur-sm">
                    <span className="h-1.5 w-1.5 rounded-full bg-[#6bc78b]" />
                    Demo Telemetry
                  </div>
                </div>
              </section>

              {/* 4 KPI Cards (Real Live Values) */}
              <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-2xl border border-[#e5e7df] bg-white p-5 space-y-3">
                  <div className="flex items-center gap-2.5">
                    <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#edf2ec] text-[#2c5e41]">
                      <Truck className="h-4 w-4" />
                    </span>
                    <span className="text-[13px] font-medium text-[#5c6a62]">Active vehicles</span>
                  </div>
                  <div className="text-[30px] font-bold tracking-tight text-[#16201b] tabular-nums leading-none">
                    {activeVehicles} <span className="text-[#95a099] font-semibold">/ {totalVehicles}</span>
                  </div>
                  <div className="text-xs text-[#6e7b74] tabular-nums">
                    <span className="font-semibold text-[#286643]">↗ {activePct}%</span> of demo fleet
                  </div>
                </div>

                <div className="rounded-2xl border border-[#e5e7df] bg-white p-5 space-y-3">
                  <div className="flex items-center gap-2.5">
                    <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#e9f4ec] text-[#286643]">
                      <BatteryCharging className="h-4 w-4" />
                    </span>
                    <span className="text-[13px] font-medium text-[#5c6a62]">Average battery</span>
                  </div>
                  <div className="text-[30px] font-bold tracking-tight text-[#16201b] tabular-nums leading-none">
                    {avgBattery}%
                  </div>
                  <div className="text-xs text-[#6e7b74] tabular-nums">
                    <span className="font-semibold text-[#286643]">
                      {data.analytics.low_battery_count === 0 ? 'Healthy' : `${data.analytics.low_battery_count} low`}
                    </span>{' '}
                    · 20–80% guardrails
                  </div>
                </div>

                <div className="rounded-2xl border border-[#e5e7df] bg-white p-5 space-y-3">
                  <div className="flex items-center gap-2.5">
                    <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#fbf2dc] text-[#946b18]">
                      <Route className="h-4 w-4" />
                    </span>
                    <span className="text-[13px] font-medium text-[#5c6a62]">Distance today</span>
                  </div>
                  <div className="text-[30px] font-bold tracking-tight text-[#16201b] tabular-nums leading-none">
                    {totalDistanceKm} <span className="text-lg font-semibold text-[#6f7c75]">km</span>
                  </div>
                  <div className="text-xs text-[#6e7b74] tabular-nums">
                    <span className="font-semibold text-[#286643]">
                      {distanceSavedKm > 0 ? `-${distanceSavedKm} km` : `${routeReductionPct}%`}
                    </span>{' '}
                    saved via batching
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() =>
                    priorityAlerts.length > 0 ? setSelectedAlert(priorityAlerts[0]) : openLiveDrawer('activity')
                  }
                  className="rounded-2xl border border-[#e5e7df] bg-white p-5 text-left space-y-3 transition hover:border-[#d5d8ce]"
                >
                  <div className="flex items-center gap-2.5">
                    <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#fbeae7] text-[#a63a2e]">
                      <AlertTriangle className="h-4 w-4" />
                    </span>
                    <span className="text-[13px] font-medium text-[#5c6a62]">Open alerts</span>
                  </div>
                  <div className="text-[30px] font-bold tracking-tight text-[#16201b] tabular-nums leading-none">
                    {priorityAlerts.length}
                  </div>
                  <div className="text-xs text-[#6e7b74]">
                    {priorityAlerts.length > 0 ? (
                      <span className="font-semibold text-[#a63a2e]">
                        {priorityAlerts[0].severity === 'CRITICAL' ? 'Attention needed' : 'Review queue'}
                      </span>
                    ) : (
                      <span className="font-semibold text-[#286643]">All clear</span>
                    )}{' '}
                    · click to inspect
                  </div>
                </button>
              </section>

              {/* Delivery Flow & Bottleneck Intelligence (replaces Energy Usage) */}
              <DeliveryFlowIntelligence
                data={data}
                customerOverview={customerOverview}
                stationOverview={stationOverview}
                onRefresh={refresh}
                onViewRoute={(vehicleCode) => {
                  if (vehicleCode) setSelectedEv(vehicleCode);
                  setSection('routing');
                }}
              />
            </>
          )}

          {/* ══════════════════ LIVE TRACKING (Reference Screenshot 2) ══════════════════ */}
          {section === 'tracking' && (
            <>
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div>
                  <h1 className="text-[30px] font-bold tracking-tight text-[#16201b] leading-tight">
                    Live tracking
                  </h1>
                  <p className="mt-1 text-sm text-[#637069]">
                    Explore vehicle positions and active routes across Nagpur.
                  </p>
                </div>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-[#e9f4ec] px-3.5 py-1.5 text-xs font-semibold text-[#286643]">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#2f7d52]" />
                  Demo telemetry
                </span>
              </div>

              <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
                {/* Large ORIGINAL UNTOUCHED FleetMap Card */}
                <div className="rounded-2xl border border-[#e5e7df] bg-white p-5 space-y-3 lg:col-span-8">
                  <div>
                    <h3 className="text-base font-bold text-[#16201b]">Nagpur Metro Area</h3>
                    <p className="text-xs text-[#637069]">
                      Interactive fleet map &middot; vehicle positions are simulated.
                    </p>
                  </div>
                  <div className="h-[520px] w-full overflow-hidden rounded-xl border border-[#e5e7df]">
                    <FleetMap
                      embedded
                      depot={data.depot}
                      vehicles={data.vehicles}
                      orders={data.orders}
                      stations={data.charging_stations}
                      chargingSchedules={data.charging_schedules}
                      selectedVehicleCode={selectedEv}
                      onSelectVehicle={setSelectedEv}
                      simulationActive={data.simulation.running}
                      mapHeightClass="h-[520px]"
                    />
                  </div>
                </div>

                {/* Right Vehicles Panel */}
                <div className="rounded-2xl border border-[#e5e7df] bg-white p-5 space-y-4 lg:col-span-4 self-start">
                  <div>
                    <h3 className="text-base font-bold text-[#16201b]">Vehicles</h3>
                    <p className="text-xs text-[#637069] tabular-nums">
                      {trackingVehicles.length} of {data.vehicles.length} vehicles
                    </p>
                  </div>

                  <select
                    value={trackingFilter}
                    onChange={(e) => setTrackingFilter(e.target.value as typeof trackingFilter)}
                    className="h-10 w-full rounded-xl border border-[#e5e7df] bg-white px-3 text-xs font-medium text-[#2a3630] focus:border-[#253730] focus:outline-none"
                  >
                    <option value="ALL">All statuses</option>
                    <option value="On route">On route</option>
                    <option value="Charging">Charging</option>
                    <option value="Needs attention">Needs attention</option>
                    <option value="Available">Available</option>
                  </select>

                  <div className="divide-y divide-[#eff1eb]">
                    {trackingVehicles.map(({ v, pill, loc }) => {
                      const active = selectedEv === v.code;
                      return (
                        <button
                          key={v.code}
                          type="button"
                          onClick={() => setSelectedEv(active ? null : v.code)}
                          className={`flex w-full items-center justify-between gap-3 rounded-xl px-2.5 py-3 text-left transition ${
                            active ? 'bg-[#f2f5ee]' : 'hover:bg-[#f9faf6]'
                          }`}
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <Truck className="h-4 w-4 shrink-0 text-[#596760]" />
                            <div className="min-w-0">
                              <div className="text-sm font-semibold text-[#16201b]">{v.code}</div>
                              <div className="truncate text-xs text-[#6f7c75]">{loc}</div>
                            </div>
                          </div>
                          <span
                            className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold ${pill.cls}`}
                          >
                            <span className={`h-1.5 w-1.5 rounded-full ${pill.dot}`} />
                            {pill.label}
                          </span>
                        </button>
                      );
                    })}
                    {trackingVehicles.length === 0 && (
                      <p className="py-8 text-center text-xs text-[#7a867f]">No vehicles match this filter.</p>
                    )}
                  </div>
                </div>
              </div>
            </>
          )}

          {/* ══════════════════ FLEET MANAGEMENT (Reference Screenshot 3) ══════════════════ */}
          {section === 'fleet' && (
            <FleetStatusWorkspace
              vehicles={data.vehicles}
              riders={data.riders}
              chargingSchedules={data.charging_schedules}
              stations={stationOverview?.stations || []}
              backupPlans={backupPlans}
              busy={busy}
              initialSearch={globalSearch}
              onCharge={(code) => act(() => api.chargeEv(code))}
              onDrain={(code) => act(() => api.drainEv(code, 18), 'warn')}
              onPreviewRider={(code) => setPreviewEv(code)}
            />
          )}

          {/* ══════════════════ ROUTE OPTIMIZATION (Spec Section D) ══════════════════ */}
          {section === 'routing' && (
            <RouteOptimizationView
              data={data}
              customerOrders={customerOverview?.orders || []}
              dispatchEval={dispatchEval}
              busy={busy}
              selectedVehicleCode={selectedEv}
              onSelectVehicle={setSelectedEv}
              onOptimize={() => act(() => api.autoDispatch())}
              onGroupNearby={() => act(() => api.groupOrders())}
              onGenerateCustomerRoute={async (orderCode) => {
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
            />
          )}

          {/* ══════════════════ BATTERY & CHARGING ══════════════════ */}
          {section === 'charging' && (
            <div className="space-y-5">
              <div>
                <h1 className="text-[28px] font-bold tracking-tight text-[#16201b] leading-tight">
                  Battery &amp; charging
                </h1>
                <p className="mt-1 text-sm text-[#637069]">
                  Station reliability, staggered slots, and 20–80% battery health guardrails.
                </p>
              </div>
              <ChargingReliabilityView
                data={stationOverview}
                busy={busy}
                onUpdateStatus={async (code, payload) => {
                  setBusy(true);
                  try {
                    const res = await api.updateStationStatus(code, payload);
                    notify(
                      `${code} updated to ${payload.reliability_status.replace('_', ' ')}` +
                        (res.backup_plans_generated.length > 0
                          ? ` — ${res.backup_plans_generated.length} backup plan(s) generated!`
                          : '.'),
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
              <BatteryPanel vehicles={data.vehicles} model={data.battery_model} />
              {data.charging_schedules.length > 0 && (
                <section className="overflow-hidden rounded-2xl border border-[#e5e7df] bg-white">
                  <div className="border-b border-[#eceee7] px-6 py-4">
                    <h3 className="text-base font-bold text-[#16201b]">Staggered Charging Slots</h3>
                    <p className="text-xs text-[#637069]">Routine charges are capped at 80% with zero port conflicts.</p>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-[#eceee7] text-[11px] font-medium text-[#6e7a73]">
                        <tr>
                          <th className="px-6 py-3">Vehicle</th>
                          <th className="px-4 py-3">Station</th>
                          <th className="px-4 py-3">Port</th>
                          <th className="px-4 py-3">Window</th>
                          <th className="px-4 py-3">SOC Target</th>
                          <th className="px-4 py-3">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#eff1eb] tabular-nums">
                        {data.charging_schedules.map((s) => (
                          <tr key={s.schedule_id}>
                            <td className="px-6 py-3 font-semibold text-[#16201b]">{s.vehicle_code}</td>
                            <td className="px-4 py-3 text-[#435149]">{s.station_name}</td>
                            <td className="px-4 py-3 text-[#435149]">Port {s.port_number}</td>
                            <td className="px-4 py-3 text-[#435149]">{s.start_time} – {s.end_time}</td>
                            <td className="px-4 py-3 font-semibold text-[#286643]">
                              {s.start_soc_percent}% → {s.target_soc_percent}%
                            </td>
                            <td className="px-4 py-3"><StatusBadge status={s.status} /></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}
            </div>
          )}

          {/* ══════════════════ ANALYTICS ══════════════════ */}
          {section === 'analytics' && (
            <div className="space-y-5">
              <div>
                <h1 className="text-[28px] font-bold tracking-tight text-[#16201b] leading-tight">
                  Analytics
                </h1>
                <p className="mt-1 text-sm text-[#637069]">
                  Energy efficiency, CO₂ reduction, and EV-vs-petrol economics for Nagpur operations.
                </p>
              </div>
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
            </div>
          )}

          {/* ══════════════════ ORDERS & DELIVERIES (Preserved Full Workflow) ══════════════════ */}
          {section === 'orders' && (
            <div className="space-y-5">
              <div>
                <h1 className="text-[28px] font-bold tracking-tight text-[#16201b] leading-tight">
                  Orders &amp; deliveries
                </h1>
                <p className="mt-1 text-sm text-[#637069]">
                  Manage live customer orders, geographic batching, and EV-rider dispatch decisions.
                </p>
              </div>

              <ManagerCustomerOrdersPanel
                overview={customerOverview}
                busy={busy}
                onRetryPending={async () => {
                  setBusy(true);
                  try {
                    const res = await api.managerRetryPendingOrders();
                    setCustomerOverview(res.overview);
                    notify(
                      `Retried pending customer orders — assigned ${res.assigned_count}.`,
                      res.assigned_count > 0 ? 'ok' : 'warn'
                    );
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

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#e5e7df] bg-white px-5 py-4">
                <div>
                  <h3 className="text-sm font-bold text-[#16201b]">Fleet Dispatch Groups &amp; Route Optimisation</h3>
                  <p className="text-xs text-[#637069]">
                    Group pending deliveries geographically and review per-EV decision matrices.
                  </p>
                </div>
                <div className="flex gap-2">
                  <button
                    disabled={busy}
                    onClick={() => act(() => api.groupOrders())}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#e5e7df] bg-white px-3 py-2 text-xs font-semibold text-[#2a3630] hover:bg-[#f6f7f2] disabled:opacity-50"
                  >
                    <Layers className="h-3.5 w-3.5 text-[#286643]" /> Group Nearby
                  </button>
                  <button
                    disabled={busy}
                    onClick={() => act(() => api.autoDispatch())}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#d8b35e] px-3.5 py-2 text-xs font-semibold text-[#111d18] hover:bg-[#c9a24b] disabled:opacity-50"
                  >
                    <Sparkles className="h-3.5 w-3.5" /> Auto-Dispatch
                  </button>
                </div>
              </div>

              {unassignedGroups.length > 0 && (
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  {unassignedGroups.map((g) => (
                    <div
                      key={g.group_id}
                      className="rounded-2xl border border-[#e5e7df] border-l-4 border-l-[#d8b35e] bg-white p-4 space-y-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-bold text-[#16201b]">
                          {g.group_id} · {g.zones.join(' → ')}
                        </span>
                        <span className="text-xs font-semibold text-[#637069] tabular-nums">
                          {g.total_boxes} boxes · {g.round_trip_distance_km ?? g.total_distance_km} km RT
                        </span>
                      </div>
                      <p className="text-xs text-[#5d6a63]">{g.explanation}</p>
                      <div className="flex items-center gap-2 pt-1">
                        <select
                          value={overridePick[g.group_id] || ''}
                          onChange={(e) => setOverridePick((p) => ({ ...p, [g.group_id]: e.target.value }))}
                          className="rounded-xl border border-[#e5e7df] bg-[#fafbf8] px-2.5 py-1.5 text-xs"
                        >
                          <option value="">Auto (Best EV + Rider)</option>
                          {data.vehicles.map((v) => (
                            <option key={v.code} value={v.code}>
                              Override: {v.code} ({v.current_battery_percent.toFixed(0)}%)
                            </option>
                          ))}
                        </select>
                        <button
                          disabled={busy}
                          onClick={() => act(() => api.allocateGroup(g.group_id, overridePick[g.group_id] || undefined))}
                          className="rounded-xl bg-[#14211b] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1f3229]"
                        >
                          Offer to Rider
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <section className="rounded-2xl border border-[#e5e7df] bg-white overflow-hidden">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#eceee7] px-5 py-3.5">
                  <h3 className="text-sm font-bold text-[#16201b]">Route Optimisation &amp; Decision Matrix</h3>
                  <span className="rounded-full bg-[#e9f4ec] px-3 py-1 text-[11px] font-semibold text-[#286643] tabular-nums">
                    Total Saved: {(data.analytics.total_distance_saved_km ?? 0).toFixed(2)} km (
                    {data.analytics.route_reduction_pct ?? 0}%)
                  </span>
                </div>
                <div className="divide-y divide-[#eff1eb]">
                  {data.groups.map((g) => {
                    const hasMatrix = Boolean(g.decision_matrix && g.decision_matrix.length > 0);
                    const open = Boolean(expandedMatrix[g.group_id]);
                    return (
                      <div key={g.group_id} className="p-4 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-bold text-[#16201b]">{g.group_id}</span>
                            <span className="text-xs text-[#5d6a63]">{g.zones.join(' → ')}</span>
                            {g.vehicle_code ? (
                              <span className="rounded-full bg-[#14211b] px-2.5 py-0.5 text-[10px] font-bold text-white">
                                {g.vehicle_code} · {g.rider_name}
                              </span>
                            ) : (
                              <span className="rounded-full bg-[#fbf2dc] px-2.5 py-0.5 text-[10px] font-bold text-[#946b18]">
                                Pending
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2 text-[11px] tabular-nums">
                            <span className="font-semibold text-[#286643]">
                              -{(g.distance_saved_km ?? 0).toFixed(2)} km ({g.reduction_pct ?? 0}%)
                            </span>
                            {hasMatrix && (
                              <button
                                type="button"
                                onClick={() => setExpandedMatrix((m) => ({ ...m, [g.group_id]: !open }))}
                                className="inline-flex items-center gap-1 rounded-lg border border-[#e5e7df] px-2 py-1 text-[11px] font-semibold text-[#4f5d56] hover:bg-[#f6f7f2]"
                              >
                                {open ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />} Matrix
                              </button>
                            )}
                          </div>
                        </div>
                        {hasMatrix && open && (
                          <div className="overflow-x-auto rounded-xl border border-[#e5e7df] bg-[#fafbf8]">
                            <table className="w-full text-left text-[11px]">
                              <thead className="bg-[#f2f4ee] text-[10px] uppercase text-[#6e7a73]">
                                <tr>
                                  <th className="px-3 py-2">EV / Rider</th>
                                  <th className="px-3 py-2 text-right">SOC</th>
                                  <th className="px-3 py-2 text-center">Rider</th>
                                  <th className="px-3 py-2 text-center">Reserve</th>
                                  <th className="px-3 py-2">Outcome</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-[#eceee7]">
                                {g.decision_matrix!.map((row) => (
                                  <tr
                                    key={row.vehicle_code}
                                    className={
                                      row.selected ? 'bg-[#e9f4ec]/60' : row.passed ? 'bg-white' : 'bg-[#fbeae7]/50'
                                    }
                                  >
                                    <td className="px-3 py-2 font-bold text-[#16201b]">
                                      {row.vehicle_code} ({row.rider_name})
                                    </td>
                                    <td className="px-3 py-2 text-right tabular-nums">
                                      {row.current_soc_percent.toFixed(1)}%
                                    </td>
                                    <td className="px-3 py-2 text-center">
                                      {row.checks.rider_available ? (
                                        <CheckCircle2 className="inline h-3.5 w-3.5 text-[#2f7d52]" />
                                      ) : (
                                        <XCircle className="inline h-3.5 w-3.5 text-[#c0483a]" />
                                      )}
                                    </td>
                                    <td className="px-3 py-2 text-center">
                                      {row.checks.round_trip_reserve_ok ? (
                                        <CheckCircle2 className="inline h-3.5 w-3.5 text-[#2f7d52]" />
                                      ) : (
                                        <XCircle className="inline h-3.5 w-3.5 text-[#c0483a]" />
                                      )}
                                    </td>
                                    <td className="px-3 py-2">
                                      {row.selected ? (
                                        <strong className="text-[#286643]">SELECTED</strong>
                                      ) : row.passed ? (
                                        'Eligible'
                                      ) : (
                                        <span className="text-[#a63a2e]">{row.rejection_reasons.join('; ')}</span>
                                      )}
                                    </td>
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

              <section className="rounded-2xl border border-[#e5e7df] bg-white overflow-hidden">
                <div className="border-b border-[#eceee7] px-5 py-3.5">
                  <h3 className="text-sm font-bold text-[#16201b]">Active &amp; Scheduled Fleet Orders</h3>
                  <p className="text-xs text-[#637069]">
                    Customer-created orders appear in the real-time panel above.
                  </p>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#f6f7f2] text-[10px] font-semibold uppercase text-[#6e7a73]">
                      <tr>
                        <th className="px-4 py-2.5">Order</th>
                        <th className="px-4 py-2.5">Area</th>
                        <th className="px-4 py-2.5">Group / Stop</th>
                        <th className="px-4 py-2.5">Status</th>
                        <th className="px-4 py-2.5">EV</th>
                        <th className="px-4 py-2.5">Boxes / km</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#eff1eb]">
                      {data.orders.map((o) => (
                        <tr key={o.delivery_id}>
                          <td className="px-4 py-2.5 font-bold text-[#16201b]">#{o.delivery_id}</td>
                          <td className="px-4 py-2.5 font-medium text-[#2a3630]">{o.customer_zone}</td>
                          <td className="px-4 py-2.5 text-[#5d6a63]">
                            {o.group_id ? `${o.group_id} · Stop ${o.sequence_index || 1}` : '—'}
                          </td>
                          <td className="px-4 py-2.5"><StatusBadge status={o.lifecycle} /></td>
                          <td className="px-4 py-2.5 font-bold text-[#16201b]">{o.assigned_vehicle_code || '—'}</td>
                          <td className="px-4 py-2.5 text-[#637069] tabular-nums">
                            {o.box_count} · {o.distance_from_shop_km} km
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>
          )}

        </main>
      </div>

      {/* Existing Live Operations Drawer preserved 100% untouched */}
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
