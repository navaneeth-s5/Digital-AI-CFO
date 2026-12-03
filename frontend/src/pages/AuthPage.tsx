import React, { useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { AlertCircle, Landmark, Lock, Mail, ShieldCheck, User } from 'lucide-react';
import { ApiError } from '../api/client';
import { useRole } from '../context/RoleContext';
import { ActorRole } from '../types';

type AuthTab = 'login' | 'register';

const ROLE_OPTIONS: Array<{ value: Exclude<ActorRole, 'SYSTEM'>; label: string; hint: string }> = [
  { value: 'MSME_OWNER', label: 'MSME Owner', hint: 'Full treasury, approvals & consent governance' },
  { value: 'MSME_FINANCE', label: 'Finance Controller', hint: 'Bank staging, invoices & FX execution' },
  { value: 'BANK_RM', label: 'Bank Relationship Manager', hint: 'Consented portfolio & credit signals' },
  { value: 'AUDITOR', label: 'Compliance Auditor', hint: 'Read-only audit trail & verification' },
];

export const AuthPage: React.FC = () => {
  const { user, authLoading, login, register } = useRole();
  const navigate = useNavigate();

  const [tab, setTab] = useState<AuthTab>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [role, setRole] = useState<Exclude<ActorRole, 'SYSTEM'>>('MSME_OWNER');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!authLoading && user) {
    return <Navigate to={user.role === 'BANK_RM' ? '/rm-portfolio' : '/'} replace />;
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const authedUser =
        tab === 'login'
          ? await login({ email: email.trim(), password })
          : await register({
              email: email.trim(),
              password,
              full_name: fullName.trim(),
              role,
            });
      navigate(authedUser.role === 'BANK_RM' ? '/rm-portfolio' : '/', { replace: true });
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else if (err instanceof Error) {
        setError(err.message);
      } else {
        setError('Authentication failed. Please check your credentials.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-[#081B4B] via-[#0F2766] to-[#1E3A8A] px-4 py-10">
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-white/15 bg-white shadow-2xl">
        {/* Header */}
        <div className="border-b border-slate-100 bg-slate-50/70 px-6 py-5">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-[#5B4CE2] to-[#2563EB] shadow-sm">
              <Landmark className="h-5 w-5 text-white" />
            </div>
            <div>
              <h1 className="text-base font-bold tracking-tight text-slate-900">
                SME Digital CFO
              </h1>
              <p className="text-xs text-slate-500">
                Enterprise Treasury &amp; CBS-Independent Intelligence
              </p>
            </div>
          </div>

          {/* Tabs */}
          <div className="mt-5 grid grid-cols-2 rounded-xl bg-slate-200/70 p-1">
            <button
              type="button"
              onClick={() => {
                setTab('login');
                setError(null);
              }}
              className={`rounded-lg py-1.5 text-xs font-semibold transition ${
                tab === 'login'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('register');
                setError(null);
              }}
              className={`rounded-lg py-1.5 text-xs font-semibold transition ${
                tab === 'register'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Create Account
            </button>
          </div>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="space-y-4 px-6 py-6">
          {error && (
            <div className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
              <span>{error}</span>
            </div>
          )}

          {tab === 'register' && (
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                Full Name
              </label>
              <div className="relative">
                <User className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-400" />
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Aarav Mehta"
                  className="w-full rounded-xl border border-slate-200 bg-white py-2 pr-3 pl-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#5B4CE2] focus:outline-none focus:ring-2 focus:ring-[#5B4CE2]/20"
                />
              </div>
            </div>
          )}

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-700">
              Work Email
            </label>
            <div className="relative">
              <Mail className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-400" />
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="cfo@company.com"
                className="w-full rounded-xl border border-slate-200 bg-white py-2 pr-3 pl-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#5B4CE2] focus:outline-none focus:ring-2 focus:ring-[#5B4CE2]/20"
              />
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-700">
              Password
            </label>
            <div className="relative">
              <Lock className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-400" />
              <input
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full rounded-xl border border-slate-200 bg-white py-2 pr-3 pl-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#5B4CE2] focus:outline-none focus:ring-2 focus:ring-[#5B4CE2]/20"
              />
            </div>
          </div>

          {tab === 'register' && (
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                Governance Role
              </label>
              <div className="relative">
                <ShieldCheck className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-400" />
                <select
                  value={role}
                  onChange={(e) => setRole(e.target.value as Exclude<ActorRole, 'SYSTEM'>)}
                  className="w-full appearance-none rounded-xl border border-slate-200 bg-white py-2 pr-8 pl-9 text-sm text-slate-900 focus:border-[#5B4CE2] focus:outline-none focus:ring-2 focus:ring-[#5B4CE2]/20"
                >
                  {ROLE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label} ({opt.value})
                    </option>
                  ))}
                </select>
              </div>
              <p className="mt-1 text-[11px] text-slate-500">
                {ROLE_OPTIONS.find((o) => o.value === role)?.hint}
              </p>
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-xl bg-[#5B4CE2] py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-[#4F46E5] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {submitting
              ? tab === 'login'
                ? 'Signing in...'
                : 'Creating account...'
              : tab === 'login'
                ? 'Sign In'
                : 'Create Account'}
          </button>
        </form>
      </div>
    </div>
  );
};
