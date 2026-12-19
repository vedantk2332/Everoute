import React, { useState } from 'react';
import {
  ArrowRight,
  BatteryCharging,
  MapPin,
  Route,
  ShoppingBag,
  Truck,
  UserPlus,
  Zap,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';

const FLEET_ACCOUNTS = [
  {
    label: 'Manager',
    name: 'Priya Nair',
    detail: 'Supervision · Dispatch · Analytics',
    email: 'manager@everoute.io',
    badge: 'bg-[#e9f4ec] text-[#286643]',
  },
  {
    label: 'Rider · E1',
    name: 'Arjun Deshmukh',
    detail: 'Order #1041 · Dharampeth',
    email: 'rider1@everoute.io',
    badge: 'bg-[#eef1ed] text-[#35463d]',
  },
  {
    label: 'Rider · E2',
    name: 'Meera Joshi',
    detail: 'Order #1042 · Sadar',
    email: 'rider2@everoute.io',
    badge: 'bg-[#eef1ed] text-[#35463d]',
  },
  {
    label: 'Rider · E3',
    name: 'Kabir Kulkarni',
    detail: 'Awaiting accept · E3',
    email: 'rider3@everoute.io',
    badge: 'bg-[#fbf2dc] text-[#8a6316]',
  },
  {
    label: 'Rider · E4',
    name: 'Ananya Sharma',
    detail: 'Available · 91% battery',
    email: 'rider4@everoute.io',
    badge: 'bg-[#e9f4ec] text-[#286643]',
  },
  {
    label: 'Rider · E5',
    name: 'Rohan Verma',
    detail: 'Low battery · 18%',
    email: 'rider5@everoute.io',
    badge: 'bg-[#fbeae7] text-[#a63a2e]',
  },
];

const CUSTOMER_ACCOUNTS = [
  {
    label: 'Customer',
    name: 'Riya Patel',
    detail: 'Demo User · +91 98230 11223',
    email: 'riya.customer@everoute.io',
  },
  {
    label: 'Customer',
    name: 'Arav Deshpande',
    detail: 'Demo User · +91 98230 44556',
    email: 'arav.customer@everoute.io',
  },
];

const PLATFORM_FEATURES = [
  {
    icon: Truck,
    title: 'Intelligent fleet management.',
    desc: 'Unified visibility across vehicles, rider availability, and dispatch status.',
  },
  {
    icon: BatteryCharging,
    title: 'Battery-aware route optimization.',
    desc: 'Enforces 20% safety reserves, payload limits, and energy-efficient batching.',
  },
  {
    icon: MapPin,
    title: 'Real-time delivery tracking.',
    desc: 'Synchronized Nagpur maps connecting managers, EV riders, and customers.',
  },
];

export const LoginPage: React.FC = () => {
  const { login, register } = useAuth();
  const [panel, setPanel] = useState<'fleet' | 'customer'>('fleet');
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');

  const [email, setEmail] = useState('manager@everoute.io');
  const [password, setPassword] = useState('demo123');
  const [regName, setRegName] = useState('');
  const [regPhone, setRegPhone] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPassword, setRegPassword] = useState('');

  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const doLogin = async (e: string, p: string) => {
    setError(null);
    setSubmitting(true);
    try {
      await login(e, p);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign in failed');
    } finally {
      setSubmitting(false);
    }
  };

  const doRegister = async (ev: React.FormEvent) => {
    ev.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await register({
        name: regName.trim(),
        phone: regPhone.trim(),
        email: regEmail.trim(),
        password: regPassword,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registration failed');
    } finally {
      setSubmitting(false);
    }
  };

  const switchPanel = (next: 'fleet' | 'customer') => {
    setPanel(next);
    setError(null);
    if (next === 'fleet' && email.endsWith('.customer@everoute.io')) {
      setEmail('manager@everoute.io');
    } else if (next === 'customer' && !email.endsWith('.customer@everoute.io')) {
      setEmail('riya.customer@everoute.io');
    }
  };

  return (
    <div className="min-h-screen bg-[#f6f7f2] text-[#16201b] lg:grid lg:grid-cols-12">
      {/* ── LEFT COLUMN: Editorial Brand & Connected Route Schematic ── */}
      <aside className="relative flex flex-col justify-between overflow-hidden bg-[#111d18] px-8 py-10 text-white sm:px-12 lg:col-span-5 lg:min-h-screen lg:px-12 lg:py-12 xl:px-16">
        {/* Subtle technical route & grid illustration (static, restrained) */}
        <svg
          aria-hidden="true"
          viewBox="0 0 560 520"
          fill="none"
          className="pointer-events-none absolute -bottom-10 -right-12 h-[420px] w-[460px] opacity-65"
        >
          {/* Faint coordinate grid */}
          <path
            d="M40 120H540M40 200H540M40 280H540M40 360H540M40 440H540"
            stroke="#243a31"
            strokeWidth="1"
            strokeDasharray="2 6"
          />
          <path
            d="M120 40V500M220 40V500M320 40V500M420 40V500"
            stroke="#243a31"
            strokeWidth="1"
            strokeDasharray="2 6"
          />
          {/* Subtle topographic contour arcs */}
          <path
            d="M-20 410C90 310 190 360 300 250C400 150 470 190 580 70"
            stroke="#264236"
            strokeWidth="1.25"
          />
          <path
            d="M20 470C130 350 230 390 340 280C440 180 490 215 580 125"
            stroke="#1f372d"
            strokeWidth="1.25"
          />
          <path
            d="M80 510C180 410 290 420 390 315C460 245 520 260 585 205"
            stroke="#1c3027"
            strokeWidth="1.25"
          />
          {/* Primary connected EV route (amber gold) */}
          <path
            d="M120 410L195 340L295 310L365 210L470 145"
            stroke="#d8b35e"
            strokeWidth="1.8"
            strokeOpacity="0.8"
          />
          {/* Secondary spur route (muted sage) */}
          <path
            d="M195 340L230 245L320 200L365 210"
            stroke="#6ea887"
            strokeWidth="1.3"
            strokeDasharray="5 5"
            strokeOpacity="0.65"
          />
          <path
            d="M295 310L390 345L455 275"
            stroke="#6ea887"
            strokeWidth="1.2"
            strokeDasharray="4 6"
            strokeOpacity="0.5"
          />
          {/* Route nodes */}
          <circle cx="120" cy="410" r="9" stroke="#d8b35e" strokeWidth="1" strokeOpacity="0.35" />
          <circle cx="120" cy="410" r="4" fill="#d8b35e" />
          <circle cx="195" cy="340" r="4.5" fill="#111d18" stroke="#d8b35e" strokeWidth="1.8" />
          <circle cx="295" cy="310" r="4.5" fill="#111d18" stroke="#d8b35e" strokeWidth="1.8" />
          <circle cx="365" cy="210" r="5" fill="#111d18" stroke="#d8b35e" strokeWidth="2" />
          <circle cx="470" cy="145" r="10" stroke="#d8b35e" strokeWidth="1" strokeOpacity="0.35" />
          <circle cx="470" cy="145" r="4.5" fill="#d8b35e" />
          <circle cx="230" cy="245" r="3" fill="#6ea887" fillOpacity="0.8" />
          <circle cx="320" cy="200" r="3" fill="#6ea887" fillOpacity="0.8" />
          <circle cx="390" cy="345" r="3" fill="#6ea887" fillOpacity="0.7" />
          <circle cx="455" cy="275" r="3" fill="#6ea887" fillOpacity="0.7" />
          {/* Minimal node labels */}
          <text x="134" y="414" fill="#8ea398" fontSize="9.5" fontFamily="Inter, system-ui, sans-serif" letterSpacing="0.08em">
            HUB · SITABULDI
          </text>
          <text x="378" y="213" fill="#c7d3cc" fontSize="9.5" fontFamily="Inter, system-ui, sans-serif" letterSpacing="0.08em">
            E3 · ROUTE
          </text>
          <text x="392" y="131" fill="#d8b35e" fontSize="9.5" fontFamily="Inter, system-ui, sans-serif" letterSpacing="0.08em">
            DHARAMPETH
          </text>
        </svg>

        {/* Top Brand Mark (matches dashboard sidebar wordmark) */}
        <div className="relative z-10 flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#d8b35e] text-[#111d18] shadow-sm">
            <Zap className="h-5 w-5 fill-[#111d18]/20 stroke-[2.5]" />
          </span>
          <span className="text-[21px] font-extrabold tracking-tight text-white">
            EVEROUTE<span className="text-[#d8b35e]">.</span>
          </span>
        </div>

        {/* Center Editorial Messaging */}
        <div className="relative z-10 my-12 max-w-md space-y-6 lg:my-0">
          <div className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] px-3 py-1 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-[#d8b35e]">
            <span className="h-1.5 w-1.5 rounded-full bg-[#d8b35e]" />
            Nagpur EV Operations
          </div>

          <div className="space-y-3">
            <h1 className="text-[36px] font-bold tracking-tight text-white leading-[1.12] sm:text-[42px]">
              Move smarter.
              <br />
              <span className="text-[#d8b35e]">Go further.</span>
            </h1>
            <p className="text-[15px] font-medium text-[#dce4df]">
              Intelligent EV Fleet Scheduling &amp; Live Delivery.
            </p>
            <p className="text-sm leading-relaxed text-[#9cb0a5]">
              A unified workspace connecting fleet managers, EV riders, and customers through
              one shared dispatch engine, battery-health guardrails, and live route visibility.
            </p>
          </div>

          {/* 3 Feature Highlights */}
          <div className="space-y-3.5 border-t border-white/10 pt-6">
            {PLATFORM_FEATURES.map(({ icon: Icon, title, desc }) => (
              <div key={title} className="flex items-start gap-3.5">
                <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-white/[0.05] text-[#d8b35e]">
                  <Icon className="h-4 w-4" />
                </span>
                <div>
                  <div className="text-[13px] font-semibold text-white">{title}</div>
                  <div className="text-xs leading-relaxed text-[#92a69b]">{desc}</div>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Bottom Subtle Metadata */}
        <div className="relative z-10 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#7f9489]">
          <span>Everoute Platform · Sitabuldi Hub, Nagpur</span>
          <span className="inline-flex items-center gap-1.5">
            <Route className="h-3.5 w-3.5 text-[#d8b35e]/80" />
            Demo Telemetry Environment
          </span>
        </div>
      </aside>

      {/* ── RIGHT COLUMN: Floating Login Card ── */}
      <main className="flex flex-col items-center justify-center px-5 py-10 sm:px-10 lg:col-span-7 lg:min-h-screen lg:px-12">
        <div className="animate-card-enter w-full max-w-[540px] overflow-hidden rounded-2xl border border-[#e5e7df] bg-white shadow-[0_14px_40px_-20px_rgba(17,29,24,0.14)]">
          {/* Role Tab Switcher */}
          <div className="grid grid-cols-2 gap-1.5 border-b border-[#eceee7] bg-[#f6f7f2] p-1.5">
            <button
              type="button"
              onClick={() => switchPanel('fleet')}
              className={`inline-flex items-center justify-center gap-2 rounded-xl py-2.5 text-xs font-semibold transition-all duration-200 ${
                panel === 'fleet'
                  ? 'bg-[#14211b] text-white shadow-sm'
                  : 'text-[#5b6961] hover:bg-white/60 hover:text-[#16201b]'
              }`}
            >
              <Truck className={`h-3.5 w-3.5 ${panel === 'fleet' ? 'text-[#d8b35e]' : 'text-[#7b8880]'}`} />
              Manager &amp; Rider Login
            </button>
            <button
              type="button"
              onClick={() => switchPanel('customer')}
              className={`inline-flex items-center justify-center gap-2 rounded-xl py-2.5 text-xs font-semibold transition-all duration-200 ${
                panel === 'customer'
                  ? 'bg-[#14211b] text-white shadow-sm'
                  : 'text-[#5b6961] hover:bg-white/60 hover:text-[#16201b]'
              }`}
            >
              <ShoppingBag className={`h-3.5 w-3.5 ${panel === 'customer' ? 'text-[#d8b35e]' : 'text-[#7b8880]'}`} />
              Customer / User Login
            </button>
          </div>

          {panel === 'fleet' ? (
            <div className="p-6 sm:p-8 space-y-6">
              <div>
                <h2 className="text-xl font-bold tracking-tight text-[#16201b]">
                  Sign in to fleet workspace
                </h2>
                <p className="mt-1 text-xs text-[#637069]">
                  Select a demo account below or enter your credentials. Password:{' '}
                  <span className="font-semibold text-[#2d3933]">demo123</span>
                </p>
              </div>

              {/* Manual Email & Password Form */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  doLogin(email, password);
                }}
                className="space-y-3.5"
              >
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="block space-y-1.5">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-[#5f6d65]">
                      Email address
                    </span>
                    <input
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      type="email"
                      required
                      placeholder="name@everoute.io"
                      className="h-10 w-full rounded-xl border border-[#dfe2d9] bg-[#fafbf8] px-3.5 text-xs text-[#16201b] placeholder:text-[#8e9992] outline-none transition focus:border-[#253730] focus:bg-white focus:ring-2 focus:ring-[#253730]/10"
                    />
                  </label>
                  <label className="block space-y-1.5">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-[#5f6d65]">
                      Password
                    </span>
                    <input
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      type="password"
                      required
                      placeholder="Enter password"
                      className="h-10 w-full rounded-xl border border-[#dfe2d9] bg-[#fafbf8] px-3.5 text-xs text-[#16201b] placeholder:text-[#8e9992] outline-none transition focus:border-[#253730] focus:bg-white focus:ring-2 focus:ring-[#253730]/10"
                    />
                  </label>
                </div>

                <button
                  disabled={submitting}
                  className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-[#14211b] px-4 text-xs font-semibold text-white transition hover:bg-[#1e3229] disabled:opacity-60"
                >
                  {submitting ? 'Signing in…' : 'Sign In'}
                  {!submitting && <ArrowRight className="h-3.5 w-3.5 text-[#d8b35e]" />}
                </button>
              </form>

              {error && (
                <div className="rounded-xl border border-[#edc7c2] bg-[#fbeae7] px-3.5 py-2.5 text-xs font-medium text-[#8d3126]">
                  {error}
                </div>
              )}

              {/* Quick Demo Account Selector */}
              <div className="space-y-2.5 border-t border-[#eceee7] pt-5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[#727f78]">
                    Quick demo accounts
                  </span>
                  <span className="text-[11px] text-[#839089]">One-click sign in</span>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {FLEET_ACCOUNTS.map((acc) => (
                    <button
                      key={acc.email}
                      type="button"
                      disabled={submitting}
                      onClick={() => {
                        setEmail(acc.email);
                        setPassword('demo123');
                        doLogin(acc.email, 'demo123');
                      }}
                      className="group flex items-center justify-between rounded-xl border border-[#e5e7df] bg-[#fafbf8] px-3.5 py-2.5 text-left transition hover:border-[#c9cec2] hover:bg-white disabled:opacity-60"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-xs font-semibold text-[#16201b]">
                            {acc.name}
                          </span>
                          <span
                            className={`shrink-0 rounded-full px-2 py-0.5 text-[9.5px] font-semibold ${acc.badge}`}
                          >
                            {acc.label}
                          </span>
                        </div>
                        <div className="mt-0.5 truncate text-[11px] text-[#6d7a73]">
                          {acc.detail}
                        </div>
                      </div>
                      <ArrowRight className="ml-2 h-3.5 w-3.5 shrink-0 text-[#9aa59f] transition group-hover:translate-x-0.5 group-hover:text-[#16201b]" />
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="p-6 sm:p-8 space-y-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-xl font-bold tracking-tight text-[#16201b]">
                    Customer portal
                  </h2>
                  <p className="mt-1 text-xs text-[#637069]">
                    Place EV delivery orders and track your assigned rider live.
                  </p>
                </div>
                <div className="inline-flex rounded-xl border border-[#e5e7df] bg-[#f6f7f2] p-0.5 text-[11px] font-semibold">
                  <button
                    type="button"
                    onClick={() => {
                      setAuthMode('login');
                      setError(null);
                    }}
                    className={`rounded-lg px-3 py-1.5 transition ${
                      authMode === 'login'
                        ? 'bg-white text-[#16201b] shadow-sm'
                        : 'text-[#66736c] hover:text-[#16201b]'
                    }`}
                  >
                    Sign In
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAuthMode('register');
                      setError(null);
                    }}
                    className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 transition ${
                      authMode === 'register'
                        ? 'bg-white text-[#16201b] shadow-sm'
                        : 'text-[#66736c] hover:text-[#16201b]'
                    }`}
                  >
                    <UserPlus className="h-3 w-3" /> Register
                  </button>
                </div>
              </div>

              {authMode === 'login' ? (
                <>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      doLogin(email, password);
                    }}
                    className="space-y-3.5"
                  >
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <label className="block space-y-1.5">
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-[#5f6d65]">
                          Email address
                        </span>
                        <input
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          type="email"
                          placeholder="name@everoute.io"
                          required
                          className="h-10 w-full rounded-xl border border-[#dfe2d9] bg-[#fafbf8] px-3.5 text-xs text-[#16201b] placeholder:text-[#8e9992] outline-none transition focus:border-[#253730] focus:bg-white focus:ring-2 focus:ring-[#253730]/10"
                        />
                      </label>
                      <label className="block space-y-1.5">
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-[#5f6d65]">
                          Password
                        </span>
                        <input
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          type="password"
                          placeholder="Enter password"
                          required
                          className="h-10 w-full rounded-xl border border-[#dfe2d9] bg-[#fafbf8] px-3.5 text-xs text-[#16201b] placeholder:text-[#8e9992] outline-none transition focus:border-[#253730] focus:bg-white focus:ring-2 focus:ring-[#253730]/10"
                        />
                      </label>
                    </div>
                    <button
                      disabled={submitting}
                      className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-[#14211b] px-4 text-xs font-semibold text-white transition hover:bg-[#1e3229] disabled:opacity-60"
                    >
                      {submitting ? 'Signing in…' : 'Sign In'}
                      {!submitting && <ArrowRight className="h-3.5 w-3.5 text-[#d8b35e]" />}
                    </button>
                  </form>

                  <div className="space-y-2.5 border-t border-[#eceee7] pt-5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-[#727f78]">
                        Demo customer accounts
                      </span>
                      <span className="text-[11px] text-[#839089]">Password: demo123</span>
                    </div>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {CUSTOMER_ACCOUNTS.map((acc) => (
                        <button
                          key={acc.email}
                          type="button"
                          disabled={submitting}
                          onClick={() => {
                            setEmail(acc.email);
                            setPassword('demo123');
                            doLogin(acc.email, 'demo123');
                          }}
                          className="group flex items-center justify-between rounded-xl border border-[#e5e7df] bg-[#fafbf8] px-3.5 py-2.5 text-left transition hover:border-[#c9cec2] hover:bg-white disabled:opacity-60"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate text-xs font-semibold text-[#16201b]">
                                {acc.name}
                              </span>
                              <span className="shrink-0 rounded-full bg-[#e9f4ec] px-2 py-0.5 text-[9.5px] font-semibold text-[#286643]">
                                {acc.label}
                              </span>
                            </div>
                            <div className="mt-0.5 truncate text-[11px] text-[#6d7a73]">
                              {acc.detail}
                            </div>
                          </div>
                          <ArrowRight className="ml-2 h-3.5 w-3.5 shrink-0 text-[#9aa59f] transition group-hover:translate-x-0.5 group-hover:text-[#16201b]" />
                        </button>
                      ))}
                    </div>
                  </div>
                </>
              ) : (
                <form onSubmit={doRegister} className="space-y-3.5">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className="block space-y-1.5">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-[#5f6d65]">
                        Full name
                      </span>
                      <input
                        value={regName}
                        onChange={(e) => setRegName(e.target.value)}
                        type="text"
                        placeholder="Full name"
                        required
                        className="h-10 w-full rounded-xl border border-[#dfe2d9] bg-[#fafbf8] px-3.5 text-xs text-[#16201b] placeholder:text-[#8e9992] outline-none transition focus:border-[#253730] focus:bg-white focus:ring-2 focus:ring-[#253730]/10"
                      />
                    </label>
                    <label className="block space-y-1.5">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-[#5f6d65]">
                        Mobile number
                      </span>
                      <input
                        value={regPhone}
                        onChange={(e) => setRegPhone(e.target.value)}
                        type="tel"
                        placeholder="+91 ..."
                        required
                        className="h-10 w-full rounded-xl border border-[#dfe2d9] bg-[#fafbf8] px-3.5 text-xs text-[#16201b] placeholder:text-[#8e9992] outline-none transition focus:border-[#253730] focus:bg-white focus:ring-2 focus:ring-[#253730]/10"
                      />
                    </label>
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className="block space-y-1.5">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-[#5f6d65]">
                        Email address
                      </span>
                      <input
                        value={regEmail}
                        onChange={(e) => setRegEmail(e.target.value)}
                        type="email"
                        placeholder="you@example.com"
                        required
                        className="h-10 w-full rounded-xl border border-[#dfe2d9] bg-[#fafbf8] px-3.5 text-xs text-[#16201b] placeholder:text-[#8e9992] outline-none transition focus:border-[#253730] focus:bg-white focus:ring-2 focus:ring-[#253730]/10"
                      />
                    </label>
                    <label className="block space-y-1.5">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-[#5f6d65]">
                        Password
                      </span>
                      <input
                        value={regPassword}
                        onChange={(e) => setRegPassword(e.target.value)}
                        type="password"
                        minLength={6}
                        placeholder="Min 6 characters"
                        required
                        className="h-10 w-full rounded-xl border border-[#dfe2d9] bg-[#fafbf8] px-3.5 text-xs text-[#16201b] placeholder:text-[#8e9992] outline-none transition focus:border-[#253730] focus:bg-white focus:ring-2 focus:ring-[#253730]/10"
                      />
                    </label>
                  </div>
                  <button
                    disabled={submitting}
                    className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-[#d8b35e] px-4 text-xs font-semibold text-[#111d18] transition hover:bg-[#c9a24b] disabled:opacity-60"
                  >
                    {submitting ? 'Creating account…' : 'Create Customer Account'}
                  </button>
                </form>
              )}

              {error && (
                <div className="rounded-xl border border-[#edc7c2] bg-[#fbeae7] px-3.5 py-2.5 text-xs font-medium text-[#8d3126]">
                  {error}
                </div>
              )}
            </div>
          )}
        </div>

        <p className="mt-6 text-center text-[11px] text-[#7a867f]">
          Protected by role-based JWT authentication · Manager, Rider &amp; Customer workspaces
        </p>
      </main>
    </div>
  );
};
