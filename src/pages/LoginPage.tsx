import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  AlertTriangle,
  ArrowRight,
  KeyRound,
  Landmark,
  Loader2,
  Mail,
  Shield,
  Sparkles,
  UserCheck,
  Zap,
} from 'lucide-react';
import { DEMO_ROLE_PROFILES, useAppStore } from '@/store/appStore';
import { getDefaultRouteForRole, type UserRole } from '@/lib/rbac';
import { USE_MOCKS } from '@/lib/supabase';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { useToast } from '@/components/ui/toast';

export function LoginPage() {
  const navigate = useNavigate();
  const { isAuthenticated, role, loginWithPassword, loginDemoRole } = useAppStore();
  const { toast } = useToast();

  const [email, setEmail] = useState(import.meta.env.VITE_DEMO_EMAIL || '');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [demoLoadingRole, setDemoLoadingRole] = useState<UserRole | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    if (isAuthenticated) {
      navigate(getDefaultRouteForRole(role), { replace: true });
    }
  }, [isAuthenticated, navigate, role]);

  const formatAuthError = (err: unknown): string => {
    const msg = err instanceof Error ? err.message : 'Authentication failed';
    if (msg.toLowerCase().includes('secret api key')) {
      return 'Supabase rejected VITE_SUPABASE_ANON_KEY because it is a sb_secret_ key. Replace it in .env with your Supabase Publishable / anon key.';
    }
    return msg;
  };

  const handlePasswordLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password) {
      setAuthError('Please enter both email and password, or choose one of the 3 Demo Role cards.');
      return;
    }
    setAuthError(null);
    setSubmitting(true);
    try {
      await loginWithPassword(email.trim(), password);
      toast({
        variant: 'success',
        title: 'Signed in to Gnanova School OS',
        description: `Authenticated as ${email.trim()}`,
      });
      navigate('/dashboard', { replace: true });
    } catch (err) {
      const msg = formatAuthError(err);
      setAuthError(msg);
      toast({
        variant: 'error',
        title: 'Authentication Failed',
        description: msg,
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleDemoRoleClick = async (targetRole: UserRole) => {
    setAuthError(null);
    setDemoLoadingRole(targetRole);
    try {
      await loginDemoRole(targetRole);
      const profile = DEMO_ROLE_PROFILES.find((p) => p.role === targetRole);
      toast({
        variant: 'success',
        title: `Signed in as ${profile?.fullName ?? targetRole}`,
        description: `Role: ${targetRole}`,
      });
      navigate(getDefaultRouteForRole(targetRole), { replace: true });
    } catch (err) {
      const msg = formatAuthError(err);
      setAuthError(msg);
      toast({
        variant: 'error',
        title: 'Demo Role Login Failed',
        description: msg,
      });
    } finally {
      setDemoLoadingRole(null);
    }
  };

  const isBusy = submitting || demoLoadingRole !== null;

  return (
    <div className="grid min-h-screen grid-cols-1 bg-[#F5F7FA] lg:grid-cols-12">
      {/* Left Brand Panel */}
      <div className="relative flex flex-col justify-between overflow-hidden bg-[#0B1F3A] p-8 text-white lg:col-span-5 lg:p-12">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-24 -top-24 h-80 w-80 rounded-full bg-[#C9A96E]/10 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-24 -left-16 h-72 w-72 rounded-full bg-[#14B8A6]/10 blur-3xl"
        />

        <div className="relative z-10">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-[#C9A96E]/50 bg-[#07152B] text-[#C9A96E]">
              <Landmark className="h-5 w-5" />
            </div>
            <div>
              <span className="font-serif text-xl font-semibold tracking-tight">
                Gnanova <span className="text-[#C9A96E]">School OS</span>
              </span>
              <p className="text-[11px] uppercase tracking-[0.18em] text-slate-400">
                School Finance &amp; Operations
              </p>
            </div>
          </div>

          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35 }}
            className="mt-12 space-y-5"
          >
            <Badge variant="gold" className="border-[#C9A96E]/40 bg-[#C9A96E]/15 text-[#C9A96E]">
              <Sparkles className="h-3 w-3" />
              Supabase Direct · Strict RBAC + Realtime
            </Badge>
            <h1 className="font-serif text-3xl font-semibold leading-tight text-white sm:text-4xl">
              Autonomous fee tracking, bank reconciliation &amp; collection governance.
            </h1>
            <p className="max-w-md text-sm leading-relaxed text-slate-300">
              Built for Indian school owners, principals, and finance managers. Every action and
              workflow trigger enforces strict separation of duties.
            </p>
          </motion.div>
        </div>

        {/* Architecture summary */}
        <div className="relative z-10 mt-10 rounded-2xl border border-[#C9A96E]/25 bg-[#07152B]/80 p-5">
          <div className="flex items-center justify-between text-[11px] text-slate-400">
            <span>Control Plane</span>
            <span className="text-[#C9A96E]">
              {USE_MOCKS ? 'Local Mock Adapter' : 'Supabase Auth + school_members RBAC'}
            </span>
          </div>
          <div className="mt-4 grid grid-cols-3 gap-4 border-t border-white/10 pt-4 text-xs">
            <div>
              <p className="text-[11px] text-slate-400">Workflows</p>
              <p className="mt-1 font-semibold text-white">WF01 – WF07</p>
            </div>
            <div>
              <p className="text-[11px] text-slate-400">RBAC Roles</p>
              <div className="mt-1 font-semibold text-[#14B8A6]">4 Strict Roles</div>
            </div>
            <div>
              <p className="text-[11px] text-slate-400">Auditability</p>
              <p className="mt-1 font-semibold text-[#C9A96E]">Immutable Log</p>
            </div>
          </div>
        </div>
      </div>

      {/* Right Sign-in Panel */}
      <div className="flex flex-col justify-center px-6 py-10 sm:px-12 lg:col-span-7 lg:px-16">
        <div className="mx-auto w-full max-w-lg space-y-5">
          <div>
            <div className="flex items-center gap-2 text-xs font-medium text-[#9A7838]">
              <Shield className="h-3.5 w-3.5" />
              Supabase Authentication · Role-Based Access Control
            </div>
            <h2 className="mt-2 font-serif text-2xl font-semibold text-[#0B1F3A]">
              Sign in to your school workspace
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              Select a 1-click Demo Role card below or sign in with your Supabase credentials.
            </p>
          </div>

          {/* 3 Distinct 1-Click Demo Login Cards */}
          <div className="space-y-2.5 rounded-2xl border border-[#C9A96E]/60 bg-[#F6EFE2]/60 p-4 shadow-sm">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Zap className="h-4 w-4 text-[#9A7838]" />
                <span className="text-xs font-semibold text-[#0B1F3A]">
                  1-Click Demo Role Access
                </span>
              </div>
              <Badge variant="gold">school_members RBAC</Badge>
            </div>

            <div className="grid grid-cols-1 gap-2.5">
              {DEMO_ROLE_PROFILES.map((profile) => {
                const isCardLoading = demoLoadingRole === profile.role;
                const badgeVariant =
                  profile.role === 'PRINCIPAL'
                    ? 'gold'
                    : profile.role === 'FINANCE_MANAGER'
                      ? 'teal'
                      : profile.role === 'SCHOOL_ADMIN'
                        ? 'navy'
                        : 'slate';
                return (
                  <button
                    key={profile.role}
                    type="button"
                    disabled={isBusy}
                    onClick={() => handleDemoRoleClick(profile.role)}
                    className="flex w-full items-center justify-between gap-3 rounded-xl border border-[#C9A96E]/40 bg-white px-4 py-3 text-left transition-all hover:border-[#0B1F3A] hover:shadow-sm disabled:opacity-60"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-semibold text-[#0B1F3A]">
                          {profile.fullName}
                        </span>
                        <Badge variant={badgeVariant}>{profile.role.replace('_', ' ')}</Badge>
                      </div>
                      <p className="mt-0.5 text-[11px] text-slate-500">
                        {profile.subtitle} · <span className="font-mono">{profile.email}</span>
                      </p>
                    </div>
                    <div className="shrink-0">
                      {isCardLoading ? (
                        <Loader2 className="h-4 w-4 animate-spin text-[#0B1F3A]" />
                      ) : (
                        <UserCheck className="h-4 w-4 text-[#9A7838]" />
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {authError && (
            <div className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
              <span>{authError}</span>
            </div>
          )}

          <form
            onSubmit={handlePasswordLogin}
            className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-card"
          >
            <div className="space-y-1.5">
              <label htmlFor="login-email" className="text-xs font-medium text-[#0B1F3A]">
                Email Address
              </label>
              <div className="relative">
                <Mail className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <Input
                  id="login-email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="principal@gnanovademo.edu.in"
                  className="pl-9 text-xs"
                  disabled={isBusy}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="login-password" className="text-xs font-medium text-[#0B1F3A]">
                Password
              </label>
              <div className="relative">
                <KeyRound className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <Input
                  id="login-password"
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter password"
                  className="pl-9 text-xs"
                  disabled={isBusy}
                />
              </div>
            </div>

            <Button
              type="submit"
              variant="default"
              size="lg"
              className="w-full"
              disabled={isBusy}
            >
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Signing in...
                </>
              ) : (
                <>
                  Sign In with Supabase
                  <ArrowRight className="h-4 w-4" />
                </>
              )}
            </Button>
          </form>

          <p className="text-center text-[11px] text-slate-500">
            Default School ID:{' '}
            <code className="rounded bg-slate-200/60 px-1 py-0.5 font-mono text-[10px]">
              {import.meta.env.VITE_DEFAULT_SCHOOL_ID}
            </code>
          </p>
        </div>
      </div>
    </div>
  );
}
