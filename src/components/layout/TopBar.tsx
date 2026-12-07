import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  AlertCircle,
  Bell,
  Building2,
  ChevronDown,
  LogOut,
  Menu,
  Search,
} from 'lucide-react';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { api } from '@/api/endpoints';
import { formatRoleLabel, hasPermission, type UserRole } from '@/lib/rbac';
import { useAppStore } from '@/store/appStore';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

function getRoleBadgeVariant(role: UserRole): 'gold' | 'teal' | 'navy' | 'slate' {
  switch (role) {
    case 'PRINCIPAL':
      return 'gold';
    case 'FINANCE_MANAGER':
      return 'teal';
    case 'SCHOOL_ADMIN':
      return 'navy';
    case 'SYSTEM_ADMIN':
      return 'slate';
  }
}

export function TopBar({ onOpenMobile }: { onOpenMobile: () => void }) {
  const navigate = useNavigate();
  const { user, role, school, schoolId, schools, switchSchool, logout } = useAppStore();
  const [searchQuery, setSearchQuery] = useState('');
  const canReadStudents = hasPermission(role, 'students.read');
  const canViewExceptions = hasPermission(role, 'fees.read');

  const { data: exceptions } = useQuery({
    queryKey: ['exceptions-badge', schoolId, role],
    queryFn: () => api.getExceptions(schoolId),
    enabled: canViewExceptions,
    staleTime: 30_000,
  });

  const totalAlerts =
    (exceptions?.unmatchedTransactions.length ?? 0) +
    (exceptions?.duplicateTransactions.length ?? 0) +
    (exceptions?.failedReminders.length ?? 0);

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

        {/* Global search (hidden from SYSTEM_ADMIN to respect least privilege) */}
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

      <div className="flex items-center gap-2.5 sm:gap-3">
        {/* School Switcher */}
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <button
              type="button"
              className="hidden items-center gap-2 rounded-lg border border-[#C9A96E]/35 bg-[#F6EFE2]/50 px-3 py-1.5 text-xs font-medium text-[#0B1F3A] hover:bg-[#F6EFE2] md:inline-flex"
            >
              <Building2 className="h-3.5 w-3.5 text-[#9A7838]" />
              <span className="max-w-[200px] truncate">
                {school.name} · {school.academicYear}
              </span>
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

        {/* Notifications Bell */}
        {canViewExceptions && (
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <button
              type="button"
              aria-label="Open exceptions and alerts"
              className="relative inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-[#0B1F3A] hover:border-[#C9A96E] hover:bg-[#F5F7FA]"
            >
              <Bell className="h-4 w-4" />
              {totalAlerts > 0 && (
                <span className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-semibold text-white">
                  {totalAlerts}
                </span>
              )}
            </button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content
              align="end"
              sideOffset={6}
              className="z-50 w-80 rounded-xl border border-[#0B1F3A]/10 bg-white p-2 shadow-elevated"
            >
              <div className="flex items-center justify-between border-b border-slate-100 px-2.5 py-2">
                <span className="text-xs font-semibold text-[#0B1F3A]">
                  Operational Exceptions
                </span>
                <Badge variant="rose">{totalAlerts} active</Badge>
              </div>
              <div className="mt-1 space-y-1">
                <DropdownMenu.Item
                  onSelect={() =>
                    navigate(
                      hasPermission(role, 'view_reconciliation')
                        ? '/reconciliation?tab=unmatched'
                        : '/dashboard'
                    )
                  }
                  className="flex cursor-pointer items-center justify-between rounded-lg px-2.5 py-2 text-xs outline-none hover:bg-[#F5F7FA]"
                >
                  <span className="flex items-center gap-2 text-slate-700">
                    <AlertCircle className="h-3.5 w-3.5 text-amber-600" />
                    Unmatched bank credits
                  </span>
                  <span className="font-semibold tabular-nums text-[#0B1F3A]">
                    {exceptions?.unmatchedTransactions.length ?? 0}
                  </span>
                </DropdownMenu.Item>
                <DropdownMenu.Item
                  onSelect={() =>
                    navigate(
                      hasPermission(role, 'view_reconciliation')
                        ? '/reconciliation?tab=duplicate'
                        : '/dashboard'
                    )
                  }
                  className="flex cursor-pointer items-center justify-between rounded-lg px-2.5 py-2 text-xs outline-none hover:bg-[#F5F7FA]"
                >
                  <span className="flex items-center gap-2 text-slate-700">
                    <AlertCircle className="h-3.5 w-3.5 text-rose-600" />
                    Duplicate bank references
                  </span>
                  <span className="font-semibold tabular-nums text-[#0B1F3A]">
                    {exceptions?.duplicateTransactions.length ?? 0}
                  </span>
                </DropdownMenu.Item>
                <DropdownMenu.Item
                  onSelect={() => navigate('/reminders')}
                  className="flex cursor-pointer items-center justify-between rounded-lg px-2.5 py-2 text-xs outline-none hover:bg-[#F5F7FA]"
                >
                  <span className="flex items-center gap-2 text-slate-700">
                    <AlertCircle className="h-3.5 w-3.5 text-rose-600" />
                    Failed / blocked reminders
                  </span>
                  <span className="font-semibold tabular-nums text-[#0B1F3A]">
                    {(exceptions?.failedReminders.length ?? 0) +
                      (exceptions?.blockedReminders.length ?? 0)}
                  </span>
                </DropdownMenu.Item>
              </div>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
        )}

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
          type="button"
          variant="outline"
          size="sm"
          onClick={handleSwitchRoleLogout}
          className="border-rose-200 text-rose-700 hover:bg-rose-50"
        >
          <LogOut className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Switch Role</span>
        </Button>
      </div>
    </header>
  );
}
