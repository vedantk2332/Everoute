import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bell,
  Map as MapIcon,
  Radio,
  X,
} from 'lucide-react';
import type { DashboardData } from '../types';
import { FleetMap } from './FleetMap';
import { NotificationFeed } from './NotificationFeed';

export type DrawerSection = 'map' | 'activity';

interface LiveOperationsDrawerProps {
  open: boolean;
  onOpen: (section?: DrawerSection) => void;
  onClose: () => void;
  focusSection: DrawerSection | null;
  onFocusHandled: () => void;
  data: DashboardData;
  selectedVehicleCode: string | null;
  onSelectVehicle: (code: string | null) => void;
}

export const LiveOperationsDrawer: React.FC<LiveOperationsDrawerProps> = ({
  open,
  onOpen,
  onClose,
  focusSection,
  onFocusHandled,
  data,
  selectedVehicleCode,
  onSelectVehicle,
}) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const mapSectionRef = useRef<HTMLElement | null>(null);
  const activitySectionRef = useRef<HTMLElement | null>(null);
  const knownIdsRef = useRef<Set<number> | null>(null);
  const openRef = useRef(open);
  openRef.current = open;

  const [activeSection, setActiveSection] = useState<DrawerSection>('map');
  const [unseenIds, setUnseenIds] = useState<Set<number>>(() => new Set());
  const [recentNewIds, setRecentNewIds] = useState<Set<number>>(() => new Set());
  const [pulseAlert, setPulseAlert] = useState(false);

  // Track newly arrived events for the floating badge & in-drawer highlight
  useEffect(() => {
    const events = data.events;
    if (knownIdsRef.current === null) {
      knownIdsRef.current = new Set(events.map((e) => e.id));
      return;
    }

    const newlyArrived = events.filter((e) => !knownIdsRef.current!.has(e.id));
    if (newlyArrived.length === 0) return;

    newlyArrived.forEach((e) => knownIdsRef.current!.add(e.id));

    if (openRef.current) {
      setRecentNewIds((prev) => {
        const next = new Set(prev);
        newlyArrived.forEach((e) => next.add(e.id));
        return next;
      });
    } else {
      setUnseenIds((prev) => {
        const next = new Set(prev);
        newlyArrived.forEach((e) => next.add(e.id));
        return next;
      });
      setPulseAlert(true);
      const timer = window.setTimeout(() => setPulseAlert(false), 4000);
      return () => window.clearTimeout(timer);
    }
  }, [data.events]);

  // Promote unseen events when opening the drawer; reset highlights when closing
  useEffect(() => {
    if (open) {
      setUnseenIds((prev) => {
        if (prev.size > 0) {
          setRecentNewIds(new Set(prev));
          return new Set();
        }
        return prev;
      });
      setPulseAlert(false);
    } else {
      setRecentNewIds((prev) => (prev.size > 0 ? new Set() : prev));
    }
  }, [open]);

  // Escape key closes drawer
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const scrollToSection = useCallback((section: DrawerSection) => {
    setActiveSection(section);
    const target = section === 'map' ? mapSectionRef.current : activitySectionRef.current;
    const container = scrollRef.current;
    if (!target || !container) return;
    container.scrollTo({
      top: Math.max(0, target.offsetTop - 8),
      behavior: 'smooth',
    });
  }, []);

  // Optional jump when opened targeting a specific section (mobile / stacked mode)
  useEffect(() => {
    if (!open || !focusSection) return;
    const t = window.setTimeout(() => {
      scrollToSection(focusSection);
      onFocusHandled();
    }, 140);
    return () => window.clearTimeout(t);
  }, [open, focusSection, scrollToSection, onFocusHandled]);

  const handleStackedScroll = () => {
    const container = scrollRef.current;
    const actEl = activitySectionRef.current;
    if (!container || !actEl) return;
    const threshold = actEl.offsetTop - 120;
    setActiveSection(container.scrollTop >= threshold ? 'activity' : 'map');
  };

  const activeRoutes = useMemo(
    () => data.vehicles.filter((v) => v.status === 'On Delivery' || Boolean(v.group_id)).length,
    [data.vehicles]
  );
  const lowBatteryCount = useMemo(
    () => data.vehicles.filter((v) => v.low_battery_warning).length,
    [data.vehicles]
  );

  const unseenEvents = useMemo(
    () => data.events.filter((e) => unseenIds.has(e.id)),
    [data.events, unseenIds]
  );
  const hasCriticalUnseen = unseenEvents.some((e) => e.level === 'error') || lowBatteryCount > 0;
  const hasWarningUnseen = unseenEvents.some((e) => e.level === 'warning');
  const unseenCount = unseenIds.size;

  const statusDotClass = hasCriticalUnseen
    ? 'bg-rose-400'
    : hasWarningUnseen
    ? 'bg-amber-400'
    : 'bg-emerald-400';

  const statusRingClass = hasCriticalUnseen
    ? 'bg-rose-400/70'
    : hasWarningUnseen
    ? 'bg-amber-400/70'
    : 'bg-emerald-400/70';

  return (
    <>
      {/* Persistent Floating Right-Edge Trigger */}
      <button
        type="button"
        onClick={() => onOpen('map')}
        aria-expanded={open}
        aria-controls="everoute-live-ops-drawer"
        aria-label={`Open Live Operations drawer${unseenCount > 0 ? `, ${unseenCount} new updates` : ''}`}
        className={`group fixed right-0 top-1/2 z-40 -translate-y-1/2 flex flex-col items-center gap-2.5 rounded-l-2xl border border-r-0 px-2 py-3 sm:px-2.5 sm:py-4 text-white backdrop-blur-md transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 ${
          open
            ? 'translate-x-full opacity-0 pointer-events-none'
            : 'translate-x-0 opacity-100 hover:pr-3.5 sm:hover:pr-4'
        } ${
          hasCriticalUnseen
            ? 'border-rose-400/40 bg-slate-900/95 shadow-[-6px_4px_28px_rgba(225,29,72,0.28)]'
            : pulseAlert || data.simulation.running
            ? 'border-emerald-400/35 bg-slate-900/95 animate-tab-glow'
            : 'border-white/15 bg-slate-900/92 shadow-[-6px_4px_26px_rgba(15,23,42,0.2)] hover:border-emerald-400/40 hover:bg-slate-900'
        }`}
      >
        <span className="relative flex h-2.5 w-2.5 items-center justify-center">
          <span
            className={`absolute inline-flex h-full w-full rounded-full animate-live-beacon ${statusRingClass}`}
          />
          <span className={`relative inline-flex h-2 w-2 rounded-full ${statusDotClass}`} />
        </span>

        <span
          className={`flex h-6 w-6 items-center justify-center rounded-lg border transition-colors ${
            hasCriticalUnseen
              ? 'border-rose-400/40 bg-rose-500/20 text-rose-300'
              : 'border-emerald-400/30 bg-emerald-500/15 text-emerald-300 group-hover:bg-emerald-500/25'
          }`}
        >
          <Activity className="h-3.5 w-3.5" />
        </span>

        <span className="select-none text-[10px] font-bold uppercase tracking-[0.2em] text-slate-100 [writing-mode:vertical-rl] rotate-180">
          Live Operations
        </span>

        {unseenCount > 0 ? (
          <span
            className={`inline-flex min-w-[20px] items-center justify-center rounded-full px-1 py-0.5 text-[9px] font-extrabold tabular-nums text-white shadow-sm ${
              hasCriticalUnseen
                ? 'bg-rose-500'
                : hasWarningUnseen
                ? 'bg-amber-500'
                : 'bg-emerald-500'
            }`}
          >
            {unseenCount > 9 ? '9+' : unseenCount}
          </span>
        ) : (
          <span className="text-[8px] font-semibold uppercase tracking-widest text-emerald-300/90 [writing-mode:vertical-rl] rotate-180">
            Live
          </span>
        )}
      </button>

      {/* Subtle Backdrop Scrim */}
      <div
        onClick={onClose}
        aria-hidden="true"
        className={`fixed inset-0 z-50 bg-slate-950/25 backdrop-blur-[2px] transition-opacity duration-300 ${
          open ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
        }`}
      />

      {/* Persistent Split-Screen Command Drawer (desktop: 65% Map / 35% Activity, mobile/tablet: stacked) */}
      <aside
        id="everoute-live-ops-drawer"
        role="dialog"
        aria-modal="false"
        aria-label="Live Operations Split-Screen Drawer"
        aria-hidden={!open}
        tabIndex={-1}
        className={`fixed z-[60] flex flex-col overflow-hidden border border-slate-200/90 bg-white/97 backdrop-blur-md shadow-[-20px_16px_64px_rgba(15,23,42,0.22),0_0_0_1px_rgba(15,23,42,0.04)] transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] inset-2 rounded-2xl sm:inset-3 sm:rounded-3xl lg:top-4 lg:bottom-4 lg:right-4 lg:left-auto lg:w-[calc(100vw-32px)] lg:max-w-[1220px] xl:max-w-[1340px] ${
          open
            ? 'translate-x-0 pointer-events-auto'
            : 'translate-x-[calc(100%+32px)] pointer-events-none'
        }`}
      >
        {/* Sticky Command Header */}
        <div className="shrink-0 border-b border-slate-200/80 bg-white px-4 py-3 sm:px-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <div className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-900 text-emerald-400 shadow-sm">
                <Activity className="h-[18px] w-[18px]" />
                <span className="absolute -right-0.5 -top-0.5 flex h-2.5 w-2.5">
                  <span
                    className={`absolute inline-flex h-full w-full rounded-full animate-live-beacon ${statusRingClass}`}
                  />
                  <span className={`relative inline-flex h-2.5 w-2.5 rounded-full border-2 border-white ${statusDotClass}`} />
                </span>
              </div>

              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-bold tracking-tight text-slate-900 sm:text-[15px]">
                    Live Operations
                  </h2>
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
                      data.simulation.running
                        ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200/80'
                        : 'bg-slate-100 text-slate-600 ring-1 ring-slate-200/80'
                    }`}
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse-soft" />
                    {data.simulation.running ? 'Sim Live' : 'Live'}
                  </span>
                  <span className="hidden sm:inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800 ring-1 ring-amber-200/80">
                    <Radio className="h-2.5 w-2.5" />
                    Simulated Data
                  </span>
                  {lowBatteryCount > 0 && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 text-[10px] font-bold text-rose-700 ring-1 ring-rose-200">
                      <AlertTriangle className="h-2.5 w-2.5" />
                      {lowBatteryCount} Low SOC
                    </span>
                  )}
                </div>
                <p className="mt-0.5 truncate text-[11px] text-slate-500 tabular-nums">
                  {data.vehicles.length} EVs tracked · {activeRoutes} active route{activeRoutes === 1 ? '' : 's'} · Step {data.simulation.tick_count}
                  <span className="hidden md:inline text-slate-400"> · Map &amp; Activity synchronised to single fleet state</span>
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {selectedVehicleCode && (
                <button
                  type="button"
                  onClick={() => onSelectVehicle(null)}
                  className="hidden sm:inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1.5 text-[11px] font-semibold text-white transition hover:bg-slate-800"
                >
                  Inspecting {selectedVehicleCode}
                  <X className="h-3 w-3" />
                </button>
              )}

              <button
                type="button"
                onClick={onClose}
                aria-label="Close Live Operations drawer"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-500 transition hover:border-slate-300 hover:bg-slate-100 hover:text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Stacked Jump Pills (only on tablet/mobile below lg breakpoint) */}
          <div className="mt-2.5 flex items-center justify-between gap-2 lg:hidden">
            <div className="inline-flex items-center gap-1 rounded-xl border border-slate-200/80 bg-slate-100/80 p-0.5 text-[11px] font-semibold">
              <button
                type="button"
                onClick={() => scrollToSection('map')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 transition ${
                  activeSection === 'map'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                <MapIcon className="h-3 w-3 text-emerald-600" />
                Map
              </button>
              <button
                type="button"
                onClick={() => scrollToSection('activity')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 transition ${
                  activeSection === 'activity'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                <Bell className="h-3 w-3 text-emerald-600" />
                Live Activity
                <span className="rounded-full bg-slate-200/80 px-1.5 text-[10px] font-bold text-slate-700 tabular-nums">
                  {data.events.length}
                </span>
              </button>
            </div>
            {recentNewIds.size > 0 && (
              <span className="rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-bold uppercase text-white tabular-nums">
                {recentNewIds.size} new
              </span>
            )}
          </div>
        </div>

        {/* Split-Screen Body: Left ~65% Map | Right ~35% Independently Scrollable Live Activity */}
        <div
          ref={scrollRef}
          onScroll={handleStackedScroll}
          className="drawer-scroll relative flex-1 min-h-0 overflow-y-auto lg:overflow-hidden"
        >
          <div className="grid grid-cols-1 lg:h-full lg:min-h-0 lg:grid-cols-[minmax(0,65%)_minmax(0,35%)]">
            {/* LEFT COLUMN (~65%): Geographically Accurate Operational Map */}
            <section
              ref={mapSectionRef}
              aria-label="Live Operational Map"
              className="flex min-w-0 flex-col bg-white lg:h-full lg:min-h-0"
            >
              <FleetMap
                embedded
                fullHeight
                mapHeightClass="h-[360px] sm:h-[420px]"
                resizeSignal={open}
                depot={data.depot}
                vehicles={data.vehicles}
                orders={data.orders}
                stations={data.charging_stations}
                chargingSchedules={data.charging_schedules}
                selectedVehicleCode={selectedVehicleCode}
                onSelectVehicle={onSelectVehicle}
                simulationActive={data.simulation.mode_active || data.simulation.running}
                title="Live Fleet Map"
                subtitle="Nagpur, Maharashtra"
              />
            </section>

            {/* RIGHT COLUMN (~35%): Independently Scrollable Live Activity Feed */}
            <section
              ref={activitySectionRef}
              aria-label="Live Activity Stream"
              className="flex min-w-0 flex-col border-t border-slate-200/80 bg-slate-50/70 lg:h-full lg:min-h-0 lg:border-l lg:border-t-0"
            >
              {recentNewIds.size > 0 && (
                <div className="hidden lg:flex shrink-0 items-center justify-between border-b border-emerald-200/70 bg-emerald-50/80 px-4 py-1.5 text-[10px] font-semibold text-emerald-800">
                  <span>{recentNewIds.size} new operational event{recentNewIds.size === 1 ? '' : 's'} arrived</span>
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse-soft" />
                </div>
              )}
              <NotificationFeed
                embedded
                fullHeight
                events={data.events}
                title="Live Activity"
                maxHeightClass="max-h-[420px]"
                highlightIds={recentNewIds}
              />
            </section>
          </div>
        </div>

        {/* Slim Command Status Footer */}
        <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/80 bg-white px-4 py-2 text-[10px] text-slate-500 sm:px-5">
          <span className="truncate">
            Split-screen fleet monitor · Available across all tabs · Press{' '}
            <kbd className="rounded border border-slate-200 bg-slate-50 px-1 py-0.5 font-mono text-[9px] text-slate-600">
              Esc
            </kbd>{' '}
            to close
          </span>
          <span className="inline-flex shrink-0 items-center gap-2">
            <span className="hidden sm:inline text-slate-400">
              {data.simulation.story_step}
            </span>
            <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse-soft" />
              Synced
            </span>
          </span>
        </div>
      </aside>
    </>
  );
};
