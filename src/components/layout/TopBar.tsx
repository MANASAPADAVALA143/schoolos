import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertOctagon,
  AlertTriangle,
  Bell,
  Building2,
  CheckCircle2,
  ChevronDown,
  Loader2,
  LogOut,
  Menu,
  Play,
  Search,
} from 'lucide-react';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { operationsApi } from '@/api/operationsApi';
import { useWorkflowRunTracker } from '@/hooks/useWorkflowRunTracker';
import { formatDateTime } from '@/lib/formatters';
import { formatRoleLabel, hasPermission, type UserRole } from '@/lib/rbac';
import { useAppStore } from '@/store/appStore';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/toast';

function getRoleBadgeVariant(role: UserRole): 'gold' | 'teal' | 'navy' | 'slate' {
  switch (role) {
    case 'PRINCIPAL':
      return 'gold';
    case 'FINANCE_MANAGER':
    case 'TRANSPORT_MANAGER':
      return 'teal';
    case 'SCHOOL_ADMIN':
      return 'navy';
    case 'SYSTEM_ADMIN':
      return 'slate';
  }
}

export function TopBar({ onOpenMobile }: { onOpenMobile: () => void }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { user, role, school, schoolId, schools, switchSchool, logout } = useAppStore();
  const [searchQuery, setSearchQuery] = useState('');
  const [sweepRunId, setSweepRunId] = useState<string | null>(null);
  const [alertsMenuOpen, setAlertsMenuOpen] = useState(false);

  const canReadStudents = hasPermission(role, 'students.read');
  const canRunSweep =
    hasPermission(role, 'reports.financial.read') || hasPermission(role, 'workflows.monitor');

  const { data: openAlerts = [] } = useQuery({
    queryKey: ['system-alerts', schoolId],
    queryFn: () => operationsApi.getOpenAlerts(schoolId),
    staleTime: 20_000,
  });

  const sweepTracker = useWorkflowRunTracker(sweepRunId, {
    onSuccess: () => setSweepRunId(null),
    onError: () => setSweepRunId(null),
  });

  const sweepMutation = useMutation({
    mutationFn: () =>
      operationsApi.triggerWf06Sweep(
        { userId: user.id, userName: user.name, userRole: role, userEmail: user.email },
        schoolId
      ),
    onSuccess: (res) => {
      setSweepRunId(res.runId);
      toast({
        variant: 'info',
        title: 'Daily Sweep Queued (WF06)',
        description: `Tracking run ${res.batchId} for ageing, fleet expiry, and executive digest...`,
      });
    },
    onError: (err) => {
      toast({
        variant: 'error',
        title: 'Daily Sweep Failed',
        description: err instanceof Error ? err.message : 'Unable to trigger WF06.',
      });
    },
  });

  const resolveMutation = useMutation({
    mutationFn: (alertId: string) =>
      operationsApi.resolveAlert(
        alertId,
        { userId: user.id, userName: user.name, userRole: role, userEmail: user.email },
        schoolId
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['system-alerts', schoolId] });
      void queryClient.invalidateQueries({ queryKey: ['audit-logs'] });
      toast({
        variant: 'success',
        title: 'Alert Resolved',
        description: 'Marked resolved and recorded in immutable audit trail.',
      });
    },
    onError: (err) => {
      toast({
        variant: 'error',
        title: 'Could Not Resolve Alert',
        description: err instanceof Error ? err.message : 'Update failed.',
      });
    },
  });

  const criticalAlerts = openAlerts.filter((a) => a.severity === 'critical');
  const warningAlerts = openAlerts.filter((a) => a.severity !== 'critical');

  const handleGlobalSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchQuery.trim();
    if (!q) return;
    navigate(`/students?search=${encodeURIComponent(q)}`);
  };

  const userInitials =
    user.name
      .split(/\s+/)
      .filter(Boolean)
      .map((p) => p[0])
      .slice(0, 2)
      .join('')
      .toUpperCase() || 'GS';

  const handleSwitchRoleLogout = () => {
    void logout().then(() => navigate('/login'));
  };

  return (
    <header className="no-print sticky top-0 z-20 flex h-16 items-center justify-between gap-3 border-b border-[#0B1F3A]/10 bg-white/95 px-4 backdrop-blur supports-[backdrop-filter]:bg-white/85 lg:px-8">
      <div className="flex flex-1 items-center gap-3">
        <button
          type="button"
          onClick={onOpenMobile}
          className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-[#0B1F3A] hover:bg-slate-50 lg:hidden"
          aria-label="Open navigation menu"
        >
          <Menu className="h-4.5 w-4.5" />
        </button>

        {canReadStudents ? (
          <form onSubmit={handleGlobalSearch} className="relative w-full max-w-sm">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search student, admission no., or guardian..."
              aria-label="Global student search"
              className="h-9 w-full rounded-lg border border-slate-200 bg-[#F5F7FA] pl-9 pr-3 text-xs text-[#0B1F3A] placeholder:text-slate-400 focus:border-[#C9A96E] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#C9A96E]/40"
            />
          </form>
        ) : (
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <span className="rounded-md bg-slate-100 px-2 py-1 font-medium text-slate-700">
              Technical Operations Console
            </span>
            <span className="hidden sm:inline">Financial &amp; student PII hidden by RBAC</span>
          </div>
        )}
      </div>

      <div className="flex items-center gap-2 sm:gap-2.5">
        {/* Quick Run Daily Sweep (WF06) */}
        {canRunSweep && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => sweepMutation.mutate()}
            disabled={sweepMutation.isPending || sweepTracker.isTracking}
            className="hidden border-[#C9A96E]/45 bg-[#F6EFE2]/60 text-[#0B1F3A] hover:bg-[#F6EFE2] md:inline-flex"
            title="Trigger WF06 Daily Ageing, Fleet Expiry & Executive Digest"
          >
            {sweepMutation.isPending || sweepTracker.isTracking ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[#9A7838]" />
            ) : (
              <Play className="h-3.5 w-3.5 text-[#9A7838]" />
            )}
            <span>
              {sweepTracker.isTracking
                ? `Sweeping (${sweepTracker.elapsedSeconds}s)`
                : 'Run Daily Sweep (WF06)'}
            </span>
          </Button>
        )}

        {/* School Switcher */}
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <button
              type="button"
              className="hidden items-center gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-[#0B1F3A] hover:bg-[#F5F7FA] xl:inline-flex"
            >
              <Building2 className="h-3.5 w-3.5 text-[#9A7838]" />
              <span className="max-w-[170px] truncate">{school.name}</span>
              <ChevronDown className="h-3.5 w-3.5 text-slate-500" />
            </button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content
              align="end"
              sideOffset={6}
              className="z-50 w-72 rounded-xl border border-[#0B1F3A]/10 bg-white p-1.5 shadow-elevated"
            >
              <div className="px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                School &amp; Academic Year
              </div>
              {schools.map((s) => (
                <DropdownMenu.Item
                  key={s.id}
                  onSelect={() => switchSchool(s.id)}
                  className="flex cursor-pointer items-center justify-between rounded-lg px-2.5 py-2 text-xs text-[#0B1F3A] outline-none hover:bg-[#F5F7FA]"
                >
                  <div>
                    <p className="font-medium">{s.name}</p>
                    <p className="text-[11px] text-slate-500">
                      {s.academicYear}
                      {s.city ? ` · ${s.city}` : ''}
                    </p>
                  </div>
                  {s.id === school.id && <Badge variant="gold">Active</Badge>}
                </DropdownMenu.Item>
              ))}
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>

        {/* Live Open Alerts Bell (system_alerts) */}
        <DropdownMenu.Root open={alertsMenuOpen} onOpenChange={setAlertsMenuOpen}>
          <DropdownMenu.Trigger asChild>
            <button
              type="button"
              aria-label="Open live system alerts"
              className="relative inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-[#0B1F3A] hover:border-[#C9A96E] hover:bg-[#F5F7FA]"
            >
              <Bell className="h-4 w-4" />
              {openAlerts.length > 0 && (
                <span
                  className={`absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full px-1 text-[10px] font-semibold text-white ${
                    criticalAlerts.length > 0 ? 'bg-rose-600' : 'bg-amber-500'
                  }`}
                >
                  {openAlerts.length}
                </span>
              )}
            </button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content
              align="end"
              sideOffset={6}
              className="z-50 max-h-[440px] w-96 overflow-y-auto rounded-xl border border-[#0B1F3A]/10 bg-white p-2 shadow-elevated"
            >
              <div className="flex items-center justify-between border-b border-slate-100 px-2.5 py-2">
                <div>
                  <span className="text-xs font-semibold text-[#0B1F3A]">
                    Live Operational Alerts
                  </span>
                  <p className="text-[10px] text-slate-500">
                    {criticalAlerts.length} critical · {warningAlerts.length} warning
                  </p>
                </div>
                <Badge variant={criticalAlerts.length > 0 ? 'rose' : 'amber'}>
                  {openAlerts.length} open
                </Badge>
              </div>

              {openAlerts.length === 0 ? (
                <div className="flex flex-col items-center justify-center px-4 py-8 text-center">
                  <CheckCircle2 className="mb-2 h-6 w-6 text-teal-600" />
                  <p className="text-xs font-medium text-[#0B1F3A]">All alerts resolved</p>
                  <p className="text-[11px] text-slate-500">
                    No open system alerts for this school.
                  </p>
                </div>
              ) : (
                <div className="mt-2 space-y-3">
                  {criticalAlerts.length > 0 && (
                    <div>
                      <p className="mb-1 px-2 text-[10px] font-semibold uppercase tracking-wider text-rose-700">
                        Critical ({criticalAlerts.length})
                      </p>
                      <div className="space-y-1.5">
                        {criticalAlerts.map((alert) => (
                          <div
                            key={alert.id}
                            className="rounded-lg border border-rose-200 bg-rose-50/60 p-2.5 text-xs"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <button
                                type="button"
                                onClick={() => {
                                  setAlertsMenuOpen(false);
                                  navigate(alert.targetRoute || '/');
                                }}
                                className="flex flex-1 items-start gap-2 text-left hover:underline"
                              >
                                <AlertOctagon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600" />
                                <div>
                                  <p className="font-semibold text-rose-950">{alert.title}</p>
                                  <p className="mt-0.5 text-[11px] text-rose-800">
                                    {alert.message}
                                  </p>
                                  <p className="mt-1 text-[10px] text-rose-600">
                                    {alert.module} · {formatDateTime(alert.createdAt)}
                                  </p>
                                </div>
                              </button>
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-6 shrink-0 border-rose-300 bg-white px-2 text-[10px] text-rose-800 hover:bg-rose-100"
                                disabled={resolveMutation.isPending}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  resolveMutation.mutate(alert.id);
                                }}
                              >
                                Resolve
                              </Button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {warningAlerts.length > 0 && (
                    <div>
                      <p className="mb-1 px-2 text-[10px] font-semibold uppercase tracking-wider text-amber-700">
                        Warnings ({warningAlerts.length})
                      </p>
                      <div className="space-y-1.5">
                        {warningAlerts.map((alert) => (
                          <div
                            key={alert.id}
                            className="rounded-lg border border-amber-200 bg-amber-50/50 p-2.5 text-xs"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <button
                                type="button"
                                onClick={() => {
                                  setAlertsMenuOpen(false);
                                  navigate(alert.targetRoute || '/');
                                }}
                                className="flex flex-1 items-start gap-2 text-left hover:underline"
                              >
                                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                                <div>
                                  <p className="font-semibold text-amber-950">{alert.title}</p>
                                  <p className="mt-0.5 text-[11px] text-amber-800">
                                    {alert.message}
                                  </p>
                                  <p className="mt-1 text-[10px] text-amber-600">
                                    {alert.module} · {formatDateTime(alert.createdAt)}
                                  </p>
                                </div>
                              </button>
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-6 shrink-0 border-amber-300 bg-white px-2 text-[10px] text-amber-900 hover:bg-amber-100"
                                disabled={resolveMutation.isPending}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  resolveMutation.mutate(alert.id);
                                }}
                              >
                                Resolve
                              </Button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>

        {/* Active Role Badge + User Info + Quick Switch Role Logout */}
        <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#0B1F3A] text-xs font-semibold text-[#C9A96E]">
            {userInitials}
          </div>
          <div className="hidden sm:block">
            <p className="text-xs font-semibold leading-none text-[#0B1F3A]">{user.name}</p>
            <p className="mt-1 text-[10px] leading-none text-slate-500">{user.email}</p>
          </div>
          <Badge variant={getRoleBadgeVariant(role)} className="text-[10px] font-semibold">
            {formatRoleLabel(role)}
          </Badge>
        </div>

        <Button
          variant="ghost"
          size="sm"
          onClick={handleSwitchRoleLogout}
          className="text-xs text-slate-600 hover:text-[#0B1F3A]"
          title="Switch Role / Sign out"
        >
          <LogOut className="h-3.5 w-3.5" />
          <span className="hidden md:inline">Switch Role</span>
        </Button>
      </div>
    </header>
  );
}
