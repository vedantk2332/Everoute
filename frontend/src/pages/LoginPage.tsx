import React, { useState } from 'react';
import { ArrowRight, BatteryCharging, IndianRupee, MapPin, Radio, ShoppingBag, UserPlus } from 'lucide-react';
import { BrandLogo } from '../components/BrandLogo';
import { useAuth } from '../context/AuthContext';

const FLEET_ACCOUNTS = [
  { label: 'Manager', name: 'Priya Nair', detail: 'Supervision · Groups · Analytics · Sim', email: 'manager@everoute.io', badge: 'bg-emerald-50 text-emerald-700' },
  { label: 'Rider · E1', name: 'Arjun Deshmukh', detail: 'Order #1041 · Dharampeth', email: 'rider1@everoute.io', badge: 'bg-blue-50 text-blue-700' },
  { label: 'Rider · E2', name: 'Meera Joshi', detail: 'Order #1042 · Sadar', email: 'rider2@everoute.io', badge: 'bg-violet-50 text-violet-700' },
  { label: 'Rider · E3', name: 'Kabir Kulkarni', detail: 'Invitation awaiting accept · E3', email: 'rider3@everoute.io', badge: 'bg-orange-50 text-orange-700' },
  { label: 'Rider · E4', name: 'Ananya Sharma', detail: 'Available · High battery (91%)', email: 'rider4@everoute.io', badge: 'bg-green-50 text-green-700' },
  { label: 'Rider · E5', name: 'Rohan Verma', detail: 'Low battery EV (18%)', email: 'rider5@everoute.io', badge: 'bg-rose-50 text-rose-700' },
];

const CUSTOMER_ACCOUNTS = [
  { label: 'Customer', name: 'Riya Patel', detail: 'Demo User · +91 98230 11223', email: 'riya.customer@everoute.io' },
  { label: 'Customer', name: 'Arav Deshpande', detail: 'Demo User · +91 98230 44556', email: 'arav.customer@everoute.io' },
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

  return (
    <div className="min-h-screen bg-[#f7f8f6] px-6 py-8">
      <div className="mx-auto max-w-6xl">
        <BrandLogo />
        <div className="mt-10 grid grid-cols-1 items-center gap-10 lg:grid-cols-12">
          <div className="space-y-5 lg:col-span-5">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-800 ring-1 ring-amber-200">
              <Radio className="h-3.5 w-3.5" />
              3-Panel Real-Time EV Delivery Ecosystem
            </span>
            <h1 className="text-4xl font-bold tracking-tight text-slate-900 leading-[1.12]">
              Intelligent EV Fleet Scheduling &amp; Live Delivery.
            </h1>
            <p className="text-sm leading-relaxed text-slate-600">
              Connected <strong>Manager</strong>, <strong>EV Rider</strong>, and{' '}
              <strong>Customer</strong> portals powered by one shared backend, smart battery-aware
              rider assignment, and live WebSocket tracking — centered on{' '}
              <strong>Nagpur, Maharashtra</strong>.
            </p>
            <div className="space-y-2.5 text-xs text-slate-700">
              <div className="flex items-center gap-2"><MapPin className="h-4 w-4 text-emerald-600" /> Proximity grouping &amp; synchronized Nagpur maps</div>
              <div className="flex items-center gap-2"><BatteryCharging className="h-4 w-4 text-emerald-600" /> 20% safety reserve &amp; smart EV rider matching</div>
              <div className="flex items-center gap-2"><IndianRupee className="h-4 w-4 text-emerald-600" /> Real-time 3-window order lifecycle &amp; CO₂ impact</div>
            </div>
          </div>

          <div className="calm-card overflow-hidden lg:col-span-7">
            {/* Portal Switcher: Manager/Rider vs Customer */}
            <div className="grid grid-cols-2 border-b border-slate-100 bg-slate-50/70 p-1.5 gap-1.5">
              <button
                type="button"
                onClick={() => { setPanel('fleet'); setError(null); }}
                className={`inline-flex items-center justify-center gap-2 rounded-xl py-2.5 text-xs font-bold transition ${
                  panel === 'fleet'
                    ? 'bg-white text-slate-900 shadow-sm ring-1 ring-slate-200/80'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                <Radio className="h-3.5 w-3.5 text-emerald-600" />
                Manager &amp; Rider Login
              </button>
              <button
                type="button"
                onClick={() => { setPanel('customer'); setError(null); }}
                className={`inline-flex items-center justify-center gap-2 rounded-xl py-2.5 text-xs font-bold transition ${
                  panel === 'customer'
                    ? 'bg-slate-900 text-teal-300 shadow-sm'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                <ShoppingBag className="h-3.5 w-3.5 text-teal-400" />
                Customer / User Login
              </button>
            </div>

            {panel === 'fleet' ? (
              <div className="p-6">
                <h2 className="text-lg font-bold text-slate-900">Sign in to fleet workspace</h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  One-click accounts for testing Manager &amp; Rider workflows (password: <strong>demo123</strong>)
                </p>

                <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {FLEET_ACCOUNTS.map((acc) => (
                    <button
                      key={acc.email}
                      disabled={submitting}
                      onClick={() => { setEmail(acc.email); setPassword('demo123'); doLogin(acc.email, 'demo123'); }}
                      className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-left transition hover:border-emerald-300 hover:bg-emerald-50/50 disabled:opacity-60"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-sm font-bold text-slate-900">{acc.name}</span>
                          <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${acc.badge}`}>{acc.label}</span>
                        </div>
                        <div className="truncate text-[11px] text-slate-500">{acc.detail}</div>
                      </div>
                      <ArrowRight className="ml-2 h-4 w-4 shrink-0 text-slate-400" />
                    </button>
                  ))}
                </div>

                <form onSubmit={(e) => { e.preventDefault(); doLogin(email, password); }} className="mt-4 grid grid-cols-1 gap-2 border-t border-slate-100 pt-4 sm:grid-cols-3">
                  <input value={email} onChange={(e) => setEmail(e.target.value)} type="email" required className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-emerald-500" />
                  <input value={password} onChange={(e) => setPassword(e.target.value)} type="password" required className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-emerald-500" />
                  <button disabled={submitting} className="rounded-xl bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60">
                    {submitting ? 'Signing in…' : 'Sign In'}
                  </button>
                </form>
                {error && <div className="mt-2 rounded-lg bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">{error}</div>}
              </div>
            ) : (
              <div className="bg-gradient-to-br from-[#070d18] via-[#0b1324] to-[#08151b] p-6 text-slate-100">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-lg font-bold text-white">Everoute Customer Portal</h2>
                    <p className="mt-0.5 text-xs text-slate-400">
                      Place live EV orders &amp; track your rider in real time
                    </p>
                  </div>
                  <div className="inline-flex rounded-xl border border-white/10 bg-white/5 p-0.5 text-[11px] font-semibold">
                    <button
                      type="button"
                      onClick={() => { setAuthMode('login'); setError(null); }}
                      className={`rounded-lg px-3 py-1 transition ${authMode === 'login' ? 'bg-teal-400 text-slate-950' : 'text-slate-300 hover:text-white'}`}
                    >
                      Sign In
                    </button>
                    <button
                      type="button"
                      onClick={() => { setAuthMode('register'); setError(null); }}
                      className={`inline-flex items-center gap-1 rounded-lg px-3 py-1 transition ${authMode === 'register' ? 'bg-teal-400 text-slate-950' : 'text-slate-300 hover:text-white'}`}
                    >
                      <UserPlus className="h-3 w-3" /> Register
                    </button>
                  </div>
                </div>

                {authMode === 'login' ? (
                  <>
                    <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {CUSTOMER_ACCOUNTS.map((acc) => (
                        <button
                          key={acc.email}
                          disabled={submitting}
                          onClick={() => doLogin(acc.email, 'demo123')}
                          className="flex items-center justify-between rounded-xl border border-teal-400/20 bg-white/5 px-3.5 py-2.5 text-left transition hover:border-teal-400/60 hover:bg-teal-400/10 disabled:opacity-60"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="truncate text-sm font-bold text-white">{acc.name}</span>
                              <span className="shrink-0 rounded-full bg-teal-400/20 px-2 py-0.5 text-[10px] font-semibold text-teal-300">
                                {acc.label}
                              </span>
                            </div>
                            <div className="truncate text-[11px] text-slate-400">{acc.detail}</div>
                          </div>
                          <ArrowRight className="ml-2 h-4 w-4 shrink-0 text-teal-400" />
                        </button>
                      ))}
                    </div>

                    <form onSubmit={(e) => { e.preventDefault(); doLogin(email, password); }} className="mt-4 grid grid-cols-1 gap-2 border-t border-white/10 pt-4 sm:grid-cols-3">
                      <input
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        type="email"
                        placeholder="Email address"
                        required
                        className="rounded-xl border border-white/15 bg-white/5 px-3 py-2 text-xs text-white placeholder:text-slate-500 outline-none focus:border-teal-400"
                      />
                      <input
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        type="password"
                        placeholder="Password"
                        required
                        className="rounded-xl border border-white/15 bg-white/5 px-3 py-2 text-xs text-white placeholder:text-slate-500 outline-none focus:border-teal-400"
                      />
                      <button disabled={submitting} className="rounded-xl bg-gradient-to-r from-teal-400 to-emerald-400 px-3 py-2 text-xs font-bold text-slate-950 hover:brightness-110 disabled:opacity-60">
                        {submitting ? 'Signing in…' : 'Sign In'}
                      </button>
                    </form>
                  </>
                ) : (
                  <form onSubmit={doRegister} className="mt-4 space-y-2.5">
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      <input
                        value={regName}
                        onChange={(e) => setRegName(e.target.value)}
                        type="text"
                        placeholder="Full name"
                        required
                        className="rounded-xl border border-white/15 bg-white/5 px-3 py-2.5 text-xs text-white placeholder:text-slate-500 outline-none focus:border-teal-400"
                      />
                      <input
                        value={regPhone}
                        onChange={(e) => setRegPhone(e.target.value)}
                        type="tel"
                        placeholder="Mobile number (+91 ...)"
                        required
                        className="rounded-xl border border-white/15 bg-white/5 px-3 py-2.5 text-xs text-white placeholder:text-slate-500 outline-none focus:border-teal-400"
                      />
                    </div>
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      <input
                        value={regEmail}
                        onChange={(e) => setRegEmail(e.target.value)}
                        type="email"
                        placeholder="Email address"
                        required
                        className="rounded-xl border border-white/15 bg-white/5 px-3 py-2.5 text-xs text-white placeholder:text-slate-500 outline-none focus:border-teal-400"
                      />
                      <input
                        value={regPassword}
                        onChange={(e) => setRegPassword(e.target.value)}
                        type="password"
                        minLength={6}
                        placeholder="Password (min 6 chars)"
                        required
                        className="rounded-xl border border-white/15 bg-white/5 px-3 py-2.5 text-xs text-white placeholder:text-slate-500 outline-none focus:border-teal-400"
                      />
                    </div>
                    <button
                      disabled={submitting}
                      className="w-full rounded-xl bg-gradient-to-r from-teal-400 to-emerald-400 py-2.5 text-xs font-bold text-slate-950 transition hover:brightness-110 disabled:opacity-60"
                    >
                      {submitting ? 'Creating account…' : 'Create Customer Account'}
                    </button>
                  </form>
                )}

                {error && <div className="mt-3 rounded-lg border border-rose-400/30 bg-rose-500/15 px-3 py-2 text-xs font-medium text-rose-200">{error}</div>}
                <p className="mt-3 text-[10px] text-slate-500">Demo customer password: <strong className="text-slate-300">demo123</strong></p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
