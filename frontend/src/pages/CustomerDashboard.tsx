import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bell,
  CheckCircle2,
  Clock,
  Home,
  LogOut,
  MapPin,
  Menu,
  Minus,
  Navigation,
  Package,
  Plus,
  ShoppingBag,
  ShoppingCart,
  Trash2,
  User as UserIcon,
  X,
  Zap,
} from 'lucide-react';
import { api } from '../api';
import { CustomerTrackingMap } from '../components/CustomerTrackingMap';
import { useAuth } from '../context/AuthContext';
import { useRealtime, type RealtimeMessage } from '../hooks/useRealtime';
import type {
  AppNotification,
  CustomerCatalog,
  CustomerDashboardData,
  CustomerOrder,
  CustomerOrderItem,
} from '../types';

type Section = 'home' | 'order' | 'tracking' | 'history' | 'notifications' | 'profile';

const LIFECYCLE_STEPS = [
  { key: 'ORDER_PLACED', label: 'Placed' },
  { key: 'FINDING_RIDER', label: 'Finding EV' },
  { key: 'RIDER_ASSIGNED', label: 'Assigned' },
  { key: 'ORDER_ACCEPTED', label: 'Accepted' },
  { key: 'PICKUP_COMPLETED', label: 'Picked Up' },
  { key: 'OUT_FOR_DELIVERY', label: 'On the Way' },
  { key: 'DELIVERED', label: 'Delivered' },
];

function statusIndex(status: string): number {
  const idx = LIFECYCLE_STEPS.findIndex((s) => s.key === status);
  if (idx >= 0) return idx;
  if (status === 'RIDER_REJECTED' || status === 'ASSIGNMENT_FAILED') return 1;
  return 0;
}

function statusBadgeStyle(status: string): string {
  switch (status) {
    case 'DELIVERED':
      return 'bg-emerald-400/15 text-emerald-300 border-emerald-400/30';
    case 'OUT_FOR_DELIVERY':
    case 'PICKUP_COMPLETED':
      return 'bg-teal-400/15 text-teal-200 border-teal-400/35';
    case 'ORDER_ACCEPTED':
    case 'RIDER_ASSIGNED':
      return 'bg-sky-400/15 text-sky-200 border-sky-400/30';
    case 'FINDING_RIDER':
    case 'RIDER_REJECTED':
      return 'bg-amber-400/15 text-amber-200 border-amber-400/30';
    case 'ORDER_CANCELLED':
    case 'ASSIGNMENT_FAILED':
      return 'bg-rose-400/15 text-rose-200 border-rose-400/30';
    default:
      return 'bg-white/10 text-slate-200 border-white/15';
  }
}

function formatStatusLabel(status: string): string {
  return status.replace(/_/g, ' ');
}

function formatTime(iso: string | null): string {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch {
    return '—';
  }
}

export const CustomerDashboard: React.FC = () => {
  const { user, logout } = useAuth();
  const [section, setSection] = useState<Section>('home');
  const [mobileMenu, setMobileMenu] = useState(false);

  const [dash, setDash] = useState<CustomerDashboardData | null>(null);
  const [catalog, setCatalog] = useState<CustomerCatalog | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ title: string; message: string; level: string } | null>(null);

  // Order form state
  const [custName, setCustName] = useState(user?.name || '');
  const [custMobile, setCustMobile] = useState(user?.phone || '+91 98230 00000');
  const [pickupName, setPickupName] = useState('Everoute Sitabuldi Hub');
  const [deliveryArea, setDeliveryArea] = useState('Dharampeth');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [instructions, setInstructions] = useState('');
  const [cart, setCart] = useState<CustomerOrderItem[]>([]);
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<{ code: string; msg: string } | null>(null);

  const showToast = useCallback((title: string, message: string, level = 'info') => {
    setToast({ title, message, level });
    window.setTimeout(() => setToast(null), 5000);
  }, []);

  const refresh = useCallback(async () => {
    try {
      const [d, c] = await Promise.all([api.customerDashboard(), catalog ? Promise.resolve(catalog) : api.customerCatalog()]);
      setDash(d);
      if (!catalog) {
        setCatalog(c);
        if (c.pickup_stores.length > 0 && !pickupName) setPickupName(c.pickup_stores[0].name);
        if (c.delivery_areas.length > 0 && !deliveryArea) setDeliveryArea(c.delivery_areas[0].name);
      }
    } catch (err) {
      showToast('Sync Error', err instanceof Error ? err.message : 'Unable to load dashboard', 'error');
    } finally {
      setLoading(false);
    }
  }, [catalog, deliveryArea, pickupName, showToast]);

  useEffect(() => {
    refresh();
    const id = window.setInterval(() => {
      api.customerDashboard().then(setDash).catch(() => {});
    }, 5000);
    return () => window.clearInterval(id);
  }, [refresh]);

  // Real-time WebSocket updates across all 3 windows (zero manual refresh!)
  const handleWs = useCallback(
    (msg: RealtimeMessage) => {
      if (msg.event === 'notification') {
        const n = msg.data as AppNotification;
        showToast(n.title, n.message, n.level);
        api.customerDashboard().then(setDash).catch(() => {});
      } else if (msg.event === 'ecosystem_update') {
        api.customerDashboard().then(setDash).catch(() => {});
      } else if (msg.event === 'rider_location') {
        const d = msg.data;
        setDash((prev) => {
          if (!prev || !prev.active_order || prev.active_order.order_code !== d.order_code) return prev;
          const updatedActive: CustomerOrder = {
            ...prev.active_order,
            progress_percent: d.progress_percent,
            remaining_distance_km: d.remaining_distance_km,
            eta_minutes: d.eta_minutes,
            status: d.status,
            rider: prev.active_order.rider
              ? {
                  ...prev.active_order.rider,
                  lat: d.lat,
                  lng: d.lng,
                  battery_percent: typeof d.battery_percent === 'number' ? d.battery_percent : prev.active_order.rider.battery_percent,
                }
              : null,
          };
          return { ...prev, active_order: updatedActive };
        });
      }
    },
    [showToast]
  );

  useRealtime(handleWs, Boolean(user));

  const cartTotal = useMemo(
    () => cart.reduce((sum, it) => sum + it.quantity * it.unit_price, 0),
    [cart]
  );

  const addToCart = (itemName: string, unitPrice: number) => {
    setCart((prev) => {
      const idx = prev.findIndex((p) => p.item_name === itemName);
      if (idx >= 0) {
        return prev.map((p, i) => (i === idx ? { ...p, quantity: p.quantity + 1 } : p));
      }
      return [...prev, { item_name: itemName, quantity: 1, unit_price: unitPrice }];
    });
  };

  const updateCartQty = (idx: number, delta: number) => {
    setCart((prev) =>
      prev
        .map((it, i) => (i === idx ? { ...it, quantity: it.quantity + delta } : it))
        .filter((it) => it.quantity > 0)
    );
  };

  const submitOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (cart.length === 0) {
      setFormError('Please add at least one item to your cart.');
      return;
    }
    if (!deliveryAddress.trim()) {
      setFormError('Please enter your delivery address.');
      return;
    }
    setBusy(true);
    try {
      const selPickup = catalog?.pickup_stores.find((s) => s.name === pickupName);
      const selArea = catalog?.delivery_areas.find((a) => a.name === deliveryArea);
      if (
        selPickup && selArea &&
        Math.abs(selPickup.lat - selArea.lat) < 0.0007 &&
        Math.abs(selPickup.lng - selArea.lng) < 0.0007
      ) {
        setFormError('Pickup and delivery locations cannot be the same. Please choose two different locations.');
        setBusy(false);
        return;
      }
      const res = await api.placeCustomerOrder({
        customer_name: custName.trim() || user?.name || 'Customer',
        customer_mobile: custMobile.trim(),
        pickup_name: pickupName,
        pickup_lat: selPickup?.lat,
        pickup_lng: selPickup?.lng,
        delivery_address: deliveryAddress.trim(),
        delivery_area: deliveryArea,
        delivery_lat: selArea?.lat,
        delivery_lng: selArea?.lng,
        instructions: instructions.trim(),
        items: cart.map((c) => ({
          item_name: c.item_name,
          quantity: c.quantity,
          unit_price: c.unit_price,
        })),
      });
      setConfirmation({
        code: res.order.order_code,
        msg: res.assignment_message,
      });
      setCart([]);
      setDeliveryAddress('');
      setInstructions('');
      showToast('Order Placed!', `${res.order.order_code} saved — ${res.assigned ? 'EV rider assigned!' : 'searching for rider.'}`, res.assigned ? 'success' : 'warning');
      await refresh();
      setSection('tracking');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to place order');
    } finally {
      setBusy(false);
    }
  };

  const cancelOrder = async (code: string) => {
    setBusy(true);
    try {
      await api.cancelCustomerOrder(code);
      showToast('Order Cancelled', `${code} has been cancelled.`, 'warning');
      await refresh();
    } catch (err) {
      showToast('Cancel Failed', err instanceof Error ? err.message : 'Unable to cancel order', 'error');
    } finally {
      setBusy(false);
    }
  };

  const markAllRead = async () => {
    try {
      await api.markNotificationsRead();
      await refresh();
    } catch {
      // silent
    }
  };

  const navItems: { id: Section; label: string; icon: React.ComponentType<{ className?: string }>; badge?: number }[] = [
    { id: 'home', label: 'Home', icon: Home },
    { id: 'order', label: 'Place Order', icon: ShoppingCart },
    { id: 'tracking', label: 'Live Tracking', icon: Navigation },
    { id: 'history', label: 'Order History', icon: Package },
    { id: 'notifications', label: 'Notifications', icon: Bell, badge: dash?.unread_count || 0 },
    { id: 'profile', label: 'Profile', icon: UserIcon },
  ];

  const activeOrder = dash?.active_order || null;

  if (loading && !dash) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#060b14] text-sm text-teal-300">
        Loading Everoute Customer Portal…
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#060b14] text-slate-100 selection:bg-teal-400/30">
      {/* Subtle futuristic ambient glow */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="absolute -left-32 -top-32 h-96 w-96 rounded-full bg-teal-500/10 blur-[120px]" />
        <div className="absolute -bottom-32 right-0 h-96 w-96 rounded-full bg-emerald-500/10 blur-[130px]" />
      </div>

      {/* Live Toast Notification */}
      {toast && (
        <div
          className={`fixed bottom-5 right-5 z-[80] max-w-sm rounded-2xl border px-4 py-3 text-xs shadow-2xl backdrop-blur-xl transition ${
            toast.level === 'success'
              ? 'border-emerald-400/40 bg-[#071916]/95 text-emerald-100'
              : toast.level === 'warning'
              ? 'border-amber-400/40 bg-[#1a1507]/95 text-amber-100'
              : toast.level === 'error'
              ? 'border-rose-400/40 bg-[#1b090e]/95 text-rose-100'
              : 'border-teal-400/40 bg-[#08161f]/95 text-teal-100'
          }`}
        >
          <div className="font-bold">{toast.title}</div>
          <div className="mt-0.5 text-[11px] opacity-90">{toast.message}</div>
        </div>
      )}

      <div className="relative flex min-h-screen">
        {/* Desktop Sidebar */}
        <aside className="hidden w-64 shrink-0 flex-col border-r border-white/10 bg-[#070d18]/90 p-5 backdrop-blur-xl lg:flex">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-teal-400 to-emerald-400 text-slate-950 shadow-[0_0_20px_rgba(45,212,191,0.35)]">
              <Zap className="h-5 w-5" />
            </div>
            <div>
              <div className="text-sm font-extrabold tracking-tight text-white">Everoute</div>
              <div className="text-[10px] font-medium uppercase tracking-widest text-teal-300/80">
                Customer Portal
              </div>
            </div>
          </div>

          <nav className="mt-8 flex-1 space-y-1">
            {navItems.map((it) => {
              const Icon = it.icon;
              const active = section === it.id;
              return (
                <button
                  key={it.id}
                  type="button"
                  onClick={() => {
                    setSection(it.id);
                    if (it.id === 'notifications' && (dash?.unread_count || 0) > 0) markAllRead();
                  }}
                  className={`flex w-full items-center justify-between rounded-xl px-3.5 py-2.5 text-xs font-semibold transition ${
                    active
                      ? 'bg-gradient-to-r from-teal-400/20 to-emerald-400/10 text-teal-200 ring-1 ring-teal-400/30'
                      : 'text-slate-400 hover:bg-white/5 hover:text-white'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className={`h-4 w-4 ${active ? 'text-teal-300' : 'text-slate-500'}`} />
                    {it.label}
                  </span>
                  {it.badge ? (
                    <span className="rounded-full bg-teal-400 px-1.5 py-0.5 text-[10px] font-extrabold text-slate-950 tabular-nums">
                      {it.badge}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </nav>

          <div className="mt-4 rounded-2xl border border-white/10 bg-white/[0.03] p-3 text-xs">
            <div className="truncate font-bold text-white">{user?.name}</div>
            <div className="truncate text-[10px] text-slate-400">{user?.email}</div>
            <button
              type="button"
              onClick={logout}
              className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-white/5 py-1.5 text-[11px] font-semibold text-slate-300 transition hover:border-rose-400/40 hover:bg-rose-500/10 hover:text-rose-200"
            >
              <LogOut className="h-3.5 w-3.5" /> Sign Out
            </button>
          </div>
        </aside>

        {/* Main Content */}
        <div className="flex min-w-0 flex-1 flex-col">
          {/* Top Bar */}
          <header className="sticky top-0 z-30 flex items-center justify-between gap-3 border-b border-white/10 bg-[#070d18]/85 px-4 py-3 backdrop-blur-xl sm:px-6">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setMobileMenu((v) => !v)}
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-white/5 text-slate-200 lg:hidden"
                aria-label="Toggle menu"
              >
                {mobileMenu ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
              </button>
              <div>
                <h1 className="text-sm font-bold text-white sm:text-base">
                  {navItems.find((n) => n.id === section)?.label}
                </h1>
                <p className="text-[10px] text-teal-300/80">
                  Real-time zero-emission EV delivery · Nagpur
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setSection('order')}
                className="hidden sm:inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-teal-400 to-emerald-400 px-3.5 py-2 text-xs font-bold text-slate-950 shadow-[0_0_20px_rgba(45,212,191,0.25)] transition hover:brightness-110"
              >
                <ShoppingBag className="h-3.5 w-3.5" /> Place New Order
              </button>
              <button
                type="button"
                onClick={() => {
                  setSection('notifications');
                  if ((dash?.unread_count || 0) > 0) markAllRead();
                }}
                aria-label="Notifications"
                className="relative flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-slate-200 transition hover:border-teal-400/40"
              >
                <Bell className="h-4 w-4" />
                {(dash?.unread_count || 0) > 0 && (
                  <span className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-teal-400 px-1 text-[9px] font-extrabold text-slate-950 tabular-nums">
                    {dash!.unread_count}
                  </span>
                )}
              </button>
            </div>
          </header>

          {/* Mobile Drawer Menu */}
          {mobileMenu && (
            <div className="border-b border-white/10 bg-[#08101e] p-3 lg:hidden">
              <div className="grid grid-cols-2 gap-1.5">
                {navItems.map((it) => {
                  const Icon = it.icon;
                  return (
                    <button
                      key={it.id}
                      type="button"
                      onClick={() => { setSection(it.id); setMobileMenu(false); }}
                      className={`flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold ${
                        section === it.id ? 'bg-teal-400/20 text-teal-200' : 'text-slate-300'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      {it.label}
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                onClick={logout}
                className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-xl border border-rose-400/30 bg-rose-500/10 py-2 text-xs font-semibold text-rose-200"
              >
                <LogOut className="h-3.5 w-3.5" /> Sign Out
              </button>
            </div>
          )}

          {/* Page Body */}
          <main className="mx-auto w-full max-w-6xl flex-1 space-y-5 p-4 sm:p-6">
            {confirmation && section === 'tracking' && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-400/30 bg-emerald-400/10 px-4 py-3 text-xs text-emerald-100">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 text-emerald-300 shrink-0" />
                  <span>
                    <strong>Order {confirmation.code} confirmed!</strong> {confirmation.msg}
                  </span>
                </div>
                <button type="button" onClick={() => setConfirmation(null)} className="text-emerald-300 hover:text-white">
                  <X className="h-4 w-4" />
                </button>
              </div>
            )}

            {/* HOME */}
            {section === 'home' && (
              <div className="space-y-5">
                <section className="rounded-3xl border border-teal-400/20 bg-gradient-to-br from-[#0b1829] via-[#0a1a22] to-[#08121c] p-6 shadow-xl">
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div className="space-y-1.5">
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-teal-400/30 bg-teal-400/10 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-teal-300">
                        <Zap className="h-3 w-3" /> Eco-Smart EV Fleet
                      </span>
                      <h2 className="text-2xl font-bold tracking-tight text-white sm:text-3xl">
                        Welcome back, {user?.name?.split(' ')[0]}!
                      </h2>
                      <p className="max-w-lg text-xs text-slate-400 sm:text-sm">
                        Every order is automatically matched to the nearest battery-ready EV rider in Nagpur with real-time tracking.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSection('order')}
                      className="inline-flex items-center gap-2 rounded-2xl bg-gradient-to-r from-teal-400 to-emerald-400 px-5 py-3 text-xs font-extrabold text-slate-950 shadow-[0_0_28px_rgba(45,212,191,0.3)] transition hover:scale-[1.02]"
                    >
                      <ShoppingBag className="h-4 w-4" /> Place New Order
                    </button>
                  </div>
                </section>

                {/* KPI Strip */}
                <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                  {[
                    { label: 'Active Order', value: activeOrder ? activeOrder.order_code : 'None', sub: activeOrder ? formatStatusLabel(activeOrder.status) : 'Ready to order' },
                    { label: 'Estimated ETA', value: activeOrder ? (activeOrder.eta_minutes > 0 ? `~${activeOrder.eta_minutes}m` : 'Arrived') : '—', sub: activeOrder ? `${activeOrder.remaining_distance_km.toFixed(1)} km left` : 'No active route' },
                    { label: 'Completed Orders', value: dash?.completed_orders_count ?? 0, sub: `${dash?.total_orders_count ?? 0} total orders` },
                    { label: 'Unread Alerts', value: dash?.unread_count ?? 0, sub: 'Real-time updates' },
                  ].map((k) => (
                    <div key={k.label} className="rounded-2xl border border-white/10 bg-white/[0.04] p-4 backdrop-blur-xl">
                      <div className="text-[11px] font-medium text-slate-400">{k.label}</div>
                      <div className="mt-1 text-xl font-bold text-white tabular-nums">{k.value}</div>
                      <div className="mt-0.5 text-[10px] text-teal-300/80">{k.sub}</div>
                    </div>
                  ))}
                </section>

                <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
                  {/* Live Preview */}
                  <div className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.04] p-5 backdrop-blur-xl lg:col-span-7">
                    <div className="flex items-center justify-between">
                      <h3 className="text-sm font-bold text-white">Live Delivery Preview</h3>
                      {activeOrder && (
                        <span className={`rounded-full border px-2.5 py-0.5 text-[10px] font-bold ${statusBadgeStyle(activeOrder.status)}`}>
                          {formatStatusLabel(activeOrder.status)}
                        </span>
                      )}
                    </div>
                    {activeOrder ? (
                      <>
                        <CustomerTrackingMap order={activeOrder} heightClass="h-[270px]" />
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="text-slate-300">
                            {activeOrder.rider
                              ? <>Rider: <strong className="text-white">{activeOrder.rider.name}</strong> ({activeOrder.rider.vehicle_code} · {activeOrder.rider.battery_percent.toFixed(0)}% SOC)</>
                              : activeOrder.status_note}
                          </span>
                          <button
                            type="button"
                            onClick={() => setSection('tracking')}
                            className="font-semibold text-teal-300 hover:underline"
                          >
                            Open Full Tracker →
                          </button>
                        </div>
                      </>
                    ) : (
                      <div className="flex h-[240px] flex-col items-center justify-center rounded-2xl border border-dashed border-white/15 bg-white/[0.02] text-center p-6">
                        <Navigation className="h-8 w-8 text-teal-400/60" />
                        <p className="mt-2 text-sm font-semibold text-slate-200">No active delivery right now</p>
                        <p className="mt-1 text-xs text-slate-400">Place an order to watch live EV rider assignment &amp; route tracking.</p>
                      </div>
                    )}
                  </div>

                  {/* Notifications + Recent Orders */}
                  <div className="space-y-4 lg:col-span-5">
                    <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-4 backdrop-blur-xl">
                      <div className="mb-3 flex items-center justify-between">
                        <h3 className="text-sm font-bold text-white">Recent Notifications</h3>
                        <button type="button" onClick={() => setSection('notifications')} className="text-[11px] font-semibold text-teal-300 hover:underline">
                          View all
                        </button>
                      </div>
                      <div className="space-y-2 max-h-48 overflow-y-auto drawer-scroll">
                        {(dash?.notifications || []).slice(0, 4).map((n) => (
                          <div key={n.id} className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-xs">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-white">{n.title}</span>
                              <span className="text-[9px] text-slate-400 tabular-nums">{formatTime(n.created_at)}</span>
                            </div>
                            <p className="mt-0.5 text-[11px] text-slate-400">{n.message}</p>
                          </div>
                        ))}
                        {(dash?.notifications || []).length === 0 && (
                          <p className="py-4 text-center text-xs text-slate-500">No notifications yet.</p>
                        )}
                      </div>
                    </div>

                    <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-4 backdrop-blur-xl">
                      <h3 className="mb-3 text-sm font-bold text-white">Recent Orders</h3>
                      <div className="space-y-2">
                        {(dash?.recent_orders || []).slice(0, 3).map((o) => (
                          <div key={o.order_code} className="flex items-center justify-between rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-xs">
                            <div>
                              <div className="font-bold text-white">{o.order_code} · ₹{o.total_amount.toFixed(0)}</div>
                              <div className="text-[10px] text-slate-400">{o.delivery_area}</div>
                            </div>
                            <span className={`rounded-full border px-2 py-0.5 text-[9.5px] font-bold ${statusBadgeStyle(o.status)}`}>
                              {formatStatusLabel(o.status)}
                            </span>
                          </div>
                        ))}
                        {(dash?.recent_orders || []).length === 0 && (
                          <p className="py-4 text-center text-xs text-slate-500">Place your first EV delivery order!</p>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* PLACE NEW ORDER */}
            {section === 'order' && (
              <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
                <form onSubmit={submitOrder} className="space-y-4 rounded-2xl border border-white/10 bg-white/[0.04] p-5 backdrop-blur-xl lg:col-span-7">
                  <h2 className="text-base font-bold text-white">Place New EV Delivery Order</h2>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className="space-y-1 text-xs">
                      <span className="text-slate-400">Customer Name</span>
                      <input
                        value={custName}
                        onChange={(e) => setCustName(e.target.value)}
                        required
                        className="w-full rounded-xl border border-white/15 bg-white/5 px-3 py-2 text-xs text-white outline-none focus:border-teal-400"
                      />
                    </label>
                    <label className="space-y-1 text-xs">
                      <span className="text-slate-400">Mobile Number</span>
                      <input
                        value={custMobile}
                        onChange={(e) => setCustMobile(e.target.value)}
                        required
                        className="w-full rounded-xl border border-white/15 bg-white/5 px-3 py-2 text-xs text-white outline-none focus:border-teal-400"
                      />
                    </label>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className="space-y-1 text-xs">
                      <span className="text-slate-400">Pickup / Store Location</span>
                      <select
                        value={pickupName}
                        onChange={(e) => setPickupName(e.target.value)}
                        className="w-full rounded-xl border border-white/15 bg-[#0b1524] px-3 py-2 text-xs text-white outline-none focus:border-teal-400"
                      >
                        {(catalog?.pickup_stores || []).map((s) => (
                          <option key={s.id} value={s.name}>{s.name}</option>
                        ))}
                      </select>
                    </label>
                    <label className="space-y-1 text-xs">
                      <span className="text-slate-400">Delivery Area (Nagpur)</span>
                      <select
                        value={deliveryArea}
                        onChange={(e) => setDeliveryArea(e.target.value)}
                        className="w-full rounded-xl border border-white/15 bg-[#0b1524] px-3 py-2 text-xs text-white outline-none focus:border-teal-400"
                      >
                        {(catalog?.delivery_areas || []).map((a) => (
                          <option key={a.name} value={a.name}>{a.name}</option>
                        ))}
                      </select>
                    </label>
                  </div>

                  <label className="block space-y-1 text-xs">
                    <span className="text-slate-400">Delivery Address</span>
                    <input
                      value={deliveryAddress}
                      onChange={(e) => setDeliveryAddress(e.target.value)}
                      placeholder="Flat / house no., street, landmark"
                      required
                      className="w-full rounded-xl border border-white/15 bg-white/5 px-3 py-2 text-xs text-white placeholder:text-slate-500 outline-none focus:border-teal-400"
                    />
                  </label>

                  <label className="block space-y-1 text-xs">
                    <span className="text-slate-400">Special Delivery Instructions</span>
                    <textarea
                      value={instructions}
                      onChange={(e) => setInstructions(e.target.value)}
                      rows={2}
                      placeholder="Gate code, contactless drop, call on arrival…"
                      className="w-full rounded-xl border border-white/15 bg-white/5 px-3 py-2 text-xs text-white placeholder:text-slate-500 outline-none focus:border-teal-400"
                    />
                  </label>

                  {/* Quick-Add Catalog Items */}
                  <div className="space-y-2 border-t border-white/10 pt-3">
                    <div className="text-xs font-bold text-slate-200">Add Items to Cart</div>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {(catalog?.items || []).map((item) => (
                        <button
                          key={item.sku}
                          type="button"
                          onClick={() => addToCart(item.name, item.price)}
                          className="flex items-center justify-between rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-left text-xs transition hover:border-teal-400/50 hover:bg-teal-400/10"
                        >
                          <div className="min-w-0">
                            <div className="truncate font-semibold text-white">{item.name}</div>
                            <div className="text-[10px] text-slate-400">{item.category} · ₹{item.price.toFixed(0)}</div>
                          </div>
                          <Plus className="h-4 w-4 shrink-0 text-teal-300" />
                        </button>
                      ))}
                    </div>
                  </div>

                  {formError && (
                    <div className="rounded-xl border border-rose-400/30 bg-rose-500/15 px-3 py-2 text-xs text-rose-200">
                      {formError}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={busy || cart.length === 0}
                    className="w-full rounded-2xl bg-gradient-to-r from-teal-400 to-emerald-400 py-3 text-xs font-extrabold text-slate-950 shadow-[0_0_24px_rgba(45,212,191,0.3)] transition hover:brightness-110 disabled:opacity-50"
                  >
                    {busy ? 'Placing order & finding EV rider…' : `Confirm & Place Order · ₹${cartTotal.toFixed(0)}`}
                  </button>
                </form>

                {/* Cart Summary */}
                <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-5 backdrop-blur-xl lg:col-span-5 flex flex-col justify-between">
                  <div>
                    <h3 className="flex items-center gap-2 text-sm font-bold text-white">
                      <ShoppingCart className="h-4 w-4 text-teal-300" /> Your Cart ({cart.reduce((s, i) => s + i.quantity, 0)})
                    </h3>
                    <div className="mt-3 space-y-2">
                      {cart.length === 0 ? (
                        <p className="rounded-xl border border-dashed border-white/15 py-10 text-center text-xs text-slate-400">
                          Click any item on the left to add it to your cart.
                        </p>
                      ) : (
                        cart.map((it, idx) => (
                          <div key={`${it.item_name}-${idx}`} className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2.5 text-xs">
                            <div className="min-w-0">
                              <div className="truncate font-semibold text-white">{it.item_name}</div>
                              <div className="text-[10px] text-slate-400 tabular-nums">₹{it.unit_price.toFixed(0)} each</div>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <button type="button" onClick={() => updateCartQty(idx, -1)} className="flex h-6 w-6 items-center justify-center rounded-lg bg-white/10 text-white hover:bg-white/20">
                                <Minus className="h-3 w-3" />
                              </button>
                              <span className="w-5 text-center font-bold tabular-nums">{it.quantity}</span>
                              <button type="button" onClick={() => updateCartQty(idx, 1)} className="flex h-6 w-6 items-center justify-center rounded-lg bg-white/10 text-white hover:bg-white/20">
                                <Plus className="h-3 w-3" />
                              </button>
                              <button type="button" onClick={() => setCart((p) => p.filter((_, i) => i !== idx))} className="ml-1 text-rose-400 hover:text-rose-300">
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                  <div className="mt-5 space-y-2 border-t border-white/10 pt-4 text-xs">
                    <div className="flex justify-between text-slate-400">
                      <span>Zero-Emission EV Delivery</span>
                      <span className="text-emerald-300 font-semibold">Included</span>
                    </div>
                    <div className="flex justify-between text-base font-extrabold text-white tabular-nums">
                      <span>Total Amount</span>
                      <span className="text-teal-300">₹{cartTotal.toFixed(2)}</span>
                    </div>
                    <p className="text-[10px] text-slate-500">
                      Battery safety reserve: {catalog?.battery_reserve_pct ?? 20}% enforced automatically when selecting your rider.
                    </p>
                  </div>
                </div>
              </div>
            )}

            {/* LIVE TRACKING */}
            {section === 'tracking' && (
              activeOrder ? (
                <div className="space-y-5">
                  {/* Lifecycle Progress Bar */}
                  <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-5 backdrop-blur-xl">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-semibold text-teal-300">Order {activeOrder.order_code}</div>
                        <h2 className="text-lg font-bold text-white">{activeOrder.status_note || formatStatusLabel(activeOrder.status)}</h2>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className={`rounded-full border px-3 py-1 text-[10px] font-bold ${statusBadgeStyle(activeOrder.status)}`}>
                          {formatStatusLabel(activeOrder.status)}
                        </span>
                        {activeOrder.status !== 'DELIVERED' && activeOrder.status !== 'ORDER_CANCELLED' && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => cancelOrder(activeOrder.order_code)}
                            className="rounded-lg border border-rose-400/30 bg-rose-500/10 px-2.5 py-1 text-[10px] font-semibold text-rose-200 hover:bg-rose-500/20"
                          >
                            Cancel
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="mt-5 grid grid-cols-7 gap-1">
                      {LIFECYCLE_STEPS.map((st, idx) => {
                        const reached = idx <= statusIndex(activeOrder.status);
                        return (
                          <div key={st.key} className="text-center">
                            <div className={`h-1.5 rounded-full transition ${reached ? 'bg-gradient-to-r from-teal-400 to-emerald-400' : 'bg-white/10'}`} />
                            <div className={`mt-1.5 text-[9px] font-semibold ${reached ? 'text-teal-200' : 'text-slate-500'}`}>
                              {st.label}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
                    <div className="lg:col-span-8">
                      <CustomerTrackingMap order={activeOrder} heightClass="h-[420px]" />
                    </div>
                    <div className="space-y-4 lg:col-span-4">
                      <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-4 backdrop-blur-xl space-y-2.5 text-xs">
                        <h3 className="font-bold text-white">Assigned EV Rider</h3>
                        {activeOrder.rider ? (
                          <>
                            <div className="flex items-center gap-3">
                              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-400/20 text-xs font-extrabold text-teal-300 ring-1 ring-teal-400/40">
                                {activeOrder.rider.vehicle_code}
                              </div>
                              <div>
                                <div className="font-bold text-white">{activeOrder.rider.name}</div>
                                <div className="text-[11px] text-slate-400">{activeOrder.rider.model_name} · {activeOrder.rider.phone}</div>
                              </div>
                            </div>
                            <div className="grid grid-cols-2 gap-2 rounded-xl bg-white/[0.03] p-2.5 text-center tabular-nums">
                              <div>
                                <div className="text-[9px] text-slate-400">Battery</div>
                                <div className="font-bold text-emerald-300">{activeOrder.rider.battery_percent.toFixed(1)}%</div>
                              </div>
                              <div>
                                <div className="text-[9px] text-slate-400">ETA</div>
                                <div className="font-bold text-teal-300">{activeOrder.eta_minutes > 0 ? `~${activeOrder.eta_minutes}m` : 'Arrived'}</div>
                              </div>
                            </div>
                          </>
                        ) : (
                          <div className="rounded-xl border border-amber-400/25 bg-amber-400/10 p-3 text-amber-100">
                            No suitable EV rider currently available. Searching for an available rider.
                          </div>
                        )}
                      </div>

                      <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-4 backdrop-blur-xl space-y-2 text-xs">
                        <h3 className="font-bold text-white">Order Details</h3>
                        <div className="flex items-start gap-2 text-slate-300">
                          <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-teal-400" />
                          <span><strong>Pickup:</strong> {activeOrder.pickup_name}</span>
                        </div>
                        <div className="flex items-start gap-2 text-slate-300">
                          <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                          <span><strong>Drop:</strong> {activeOrder.delivery_address}, {activeOrder.delivery_area}</span>
                        </div>
                        <div className="border-t border-white/10 pt-2 space-y-1">
                          {activeOrder.items.map((it, i) => (
                            <div key={i} className="flex justify-between text-slate-300">
                              <span>{it.quantity}× {it.item_name}</span>
                              <span className="tabular-nums">₹{(it.line_total ?? it.quantity * it.unit_price).toFixed(0)}</span>
                            </div>
                          ))}
                          <div className="flex justify-between border-t border-white/10 pt-1.5 font-bold text-white tabular-nums">
                            <span>Total</span>
                            <span className="text-teal-300">₹{activeOrder.total_amount.toFixed(0)}</span>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center rounded-3xl border border-dashed border-white/15 bg-white/[0.03] py-20 text-center">
                  <Clock className="h-10 w-10 text-teal-400/60" />
                  <h2 className="mt-3 text-lg font-bold text-white">No Active Order to Track</h2>
                  <p className="mt-1 text-xs text-slate-400">Place a new EV delivery order to launch real-time route tracking.</p>
                  <button type="button" onClick={() => setSection('order')} className="mt-4 rounded-xl bg-gradient-to-r from-teal-400 to-emerald-400 px-5 py-2.5 text-xs font-bold text-slate-950">
                    Place New Order
                  </button>
                </div>
              )
            )}

            {/* ORDER HISTORY */}
            {section === 'history' && (
              <div className="overflow-hidden rounded-2xl border border-white/10 bg-white/[0.04] backdrop-blur-xl">
                <div className="border-b border-white/10 px-5 py-4">
                  <h2 className="text-sm font-bold text-white">Your Order History</h2>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-white/[0.03] text-[10px] uppercase text-slate-400">
                      <tr>
                        <th className="px-4 py-3">Order</th>
                        <th className="px-4 py-3">Route</th>
                        <th className="px-4 py-3">Rider / EV</th>
                        <th className="px-4 py-3">Amount</th>
                        <th className="px-4 py-3">Status</th>
                        <th className="px-4 py-3">Time</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5">
                      {(dash?.all_orders || []).map((o) => (
                        <tr key={o.order_code} className="hover:bg-white/[0.02]">
                          <td className="px-4 py-3 font-bold text-white">{o.order_code}</td>
                          <td className="px-4 py-3 text-slate-300">{o.pickup_name} → {o.delivery_area}</td>
                          <td className="px-4 py-3 text-slate-300">{o.rider ? `${o.rider.name} (${o.rider.vehicle_code})` : '—'}</td>
                          <td className="px-4 py-3 font-semibold text-teal-300 tabular-nums">₹{o.total_amount.toFixed(0)}</td>
                          <td className="px-4 py-3">
                            <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${statusBadgeStyle(o.status)}`}>
                              {formatStatusLabel(o.status)}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-slate-400 tabular-nums">{formatTime(o.created_at)}</td>
                        </tr>
                      ))}
                      {(dash?.all_orders || []).length === 0 && (
                        <tr>
                          <td colSpan={6} className="px-4 py-10 text-center text-slate-500">No orders placed yet.</td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* NOTIFICATIONS */}
            {section === 'notifications' && (
              <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-5 backdrop-blur-xl">
                <div className="mb-4 flex items-center justify-between">
                  <h2 className="text-sm font-bold text-white">Notification History</h2>
                  <button type="button" onClick={markAllRead} className="text-xs font-semibold text-teal-300 hover:underline">
                    Mark all read
                  </button>
                </div>
                <div className="space-y-2">
                  {(dash?.notifications || []).map((n) => (
                    <div key={n.id} className={`rounded-xl border px-4 py-3 text-xs ${n.is_read ? 'border-white/10 bg-white/[0.02]' : 'border-teal-400/35 bg-teal-400/10'}`}>
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-white">{n.title} {n.order_code && <span className="text-teal-300">· {n.order_code}</span>}</span>
                        <span className="text-[10px] text-slate-400 tabular-nums">{formatTime(n.created_at)}</span>
                      </div>
                      <p className="mt-1 text-slate-300">{n.message}</p>
                    </div>
                  ))}
                  {(dash?.notifications || []).length === 0 && (
                    <p className="py-10 text-center text-xs text-slate-500">No notifications yet.</p>
                  )}
                </div>
              </div>
            )}

            {/* PROFILE */}
            {section === 'profile' && (
              <div className="max-w-xl rounded-2xl border border-white/10 bg-white/[0.04] p-6 backdrop-blur-xl space-y-4">
                <div className="flex items-center gap-4">
                  <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-teal-400 to-emerald-400 text-lg font-extrabold text-slate-950">
                    {user?.name?.charAt(0).toUpperCase()}
                  </div>
                  <div>
                    <h2 className="text-lg font-bold text-white">{user?.name}</h2>
                    <div className="text-xs text-teal-300">Verified Everoute Customer</div>
                  </div>
                </div>
                <div className="space-y-2 border-t border-white/10 pt-4 text-xs">
                  <div className="flex justify-between"><span className="text-slate-400">Email</span><span className="text-white">{user?.email}</span></div>
                  <div className="flex justify-between"><span className="text-slate-400">Mobile</span><span className="text-white">{user?.phone || custMobile}</span></div>
                  <div className="flex justify-between"><span className="text-slate-400">Total Orders</span><span className="text-white tabular-nums">{dash?.total_orders_count ?? 0}</span></div>
                  <div className="flex justify-between"><span className="text-slate-400">Completed Deliveries</span><span className="text-emerald-300 font-bold tabular-nums">{dash?.completed_orders_count ?? 0}</span></div>
                </div>
                <button
                  type="button"
                  onClick={logout}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-rose-400/30 bg-rose-500/10 px-4 py-2 text-xs font-semibold text-rose-200 hover:bg-rose-500/20"
                >
                  <LogOut className="h-3.5 w-3.5" /> Sign Out Securely
                </button>
              </div>
            )}
          </main>
        </div>
      </div>
    </div>
  );
};
