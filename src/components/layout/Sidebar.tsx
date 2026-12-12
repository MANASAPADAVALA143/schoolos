import React from 'react';
import { NavLink } from 'react-router-dom';
import {
  Activity,
  BellRing,
  Bus,
  FileSpreadsheet,
  GitCompareArrows,
  Landmark,
  LayoutDashboard,
  PackageCheck,
  PieChart,
  ReceiptIndianRupee,
  ShieldCheck,
  Sparkles,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { formatRoleLabel, hasPermission } from '@/lib/rbac';
import { USE_MOCKS } from '@/lib/supabase';
import { cn } from '@/lib/utils';
import { useAppStore } from '@/store/appStore';

interface NavItem {
  label: string;
  to: string;
  icon: React.ComponentType<{ className?: string }>;
  visible: boolean;
  group: 'overview' | 'operations' | 'governance';
}

export function Sidebar({
  mobileOpen,
  onCloseMobile,
}: {
  mobileOpen: boolean;
  onCloseMobile: () => void;
}) {
  const { role, school } = useAppStore();

  const navItems: NavItem[] = [
    {
      label: 'Executive Command',
      to: '/dashboard',
      icon: LayoutDashboard,
      visible: hasPermission(role, 'reports.operational.read') && role !== 'TRANSPORT_MANAGER',
      group: 'overview',
    },
    {
      label: 'Fee & Student Ledger',
      to: '/fees',
      icon: Wallet,
      visible: hasPermission(role, 'fees.read'),
      group: 'overview',
    },
    {
      label: 'Fee Analytics',
      to: '/fee-overview',
      icon: PieChart,
      visible: hasPermission(role, 'fees.read'),
      group: 'overview',
    },
    {
      label: 'Student & Consent',
      to: '/students',
      icon: Users,
      visible: hasPermission(role, 'students.read'),
      group: 'overview',
    },
    {
      label: 'Bank Reconciliation',
      to: '/reconciliation',
      icon: GitCompareArrows,
      visible: hasPermission(role, 'payments.reconcile'),
      group: 'operations',
    },
    {
      label: 'Vendor Payables',
      to: '/vendor-payables',
      icon: ReceiptIndianRupee,
      visible: hasPermission(role, 'reports.financial.read'),
      group: 'operations',
    },
    {
      label: 'Procurement & Stock',
      to: '/procurement-inventory',
      icon: PackageCheck,
      visible: hasPermission(role, 'reports.operational.read') && role !== 'TRANSPORT_MANAGER',
      group: 'operations',
    },
    {
      label: 'Budget Control',
      to: '/budget-control',
      icon: Sparkles,
      visible: hasPermission(role, 'reports.financial.read'),
      group: 'operations',
    },
    {
      label: 'Transport & Fleet',
      to: '/transport',
      icon: Bus,
      visible: hasPermission(role, 'reports.operational.read') || hasPermission(role, 'transport.manage'),
      group: 'operations',
    },
    {
      label: 'Reminder Centre',
      to: '/reminders',
      icon: BellRing,
      visible: hasPermission(role, 'reminders.preview'),
      group: 'operations',
    },
    {
      label: 'Automation & Audit',
      to: '/workflow-monitor',
      icon: Activity,
      visible: hasPermission(role, 'workflows.monitor'),
      group: 'governance',
    },
    {
      label: hasPermission(role, 'reports.financial.read') ? 'Financial Reports' : 'Operational Reports',
      to: '/reports',
      icon: FileSpreadsheet,
      visible: hasPermission(role, 'reports.operational.read'),
      group: 'governance',
    },
    {
      label: 'Audit Trail',
      to: '/audit-trail',
      icon: ShieldCheck,
      visible: hasPermission(role, 'audit.read'),
      group: 'governance',
    },
  ];

  const groups: Array<{ id: NavItem['group']; title: string }> = [
    { id: 'overview', title: 'Executive & Fees' },
    { id: 'operations', title: 'Finance & Campus Ops' },
    { id: 'governance', title: 'Automation & Governance' },
  ];

  const sidebarContent = (
    <div className="flex h-full flex-col bg-[#0B1F3A] text-white">
      {/* Brand header */}
      <div className="flex h-16 items-center justify-between border-b border-[#C9A96E]/20 px-5">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#C9A96E]/50 bg-[#07152B] text-[#C9A96E] shadow-sm">
            <Landmark className="h-4.5 w-4.5" />
          </div>
          <div>
            <p className="font-serif text-base font-semibold tracking-tight text-white">
              Gnanova <span className="text-[#C9A96E]">School OS</span>
            </p>
            <p className="text-[10px] uppercase tracking-[0.16em] text-slate-400">
              Operations ERP
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onCloseMobile}
          className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white lg:hidden"
          aria-label="Close navigation menu"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Navigation */}
      <nav aria-label="Primary Navigation" className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
        {groups.map((grp) => {
          const items = navItems.filter((i) => i.group === grp.id && i.visible);
          if (items.length === 0) return null;
          return (
            <div key={grp.id}>
              <p className="mb-1.5 px-3 text-[10px] font-semibold uppercase tracking-[0.14em] text-[#C9A96E]/80">
                {grp.title}
              </p>
              <div className="space-y-0.5">
                {items.map((item) => {
                  const Icon = item.icon;
                  return (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      onClick={onCloseMobile}
                      className={({ isActive }) =>
                        cn(
                          'group relative flex items-center gap-3 rounded-xl px-3 py-2 text-xs font-medium transition-all',
                          isActive
                            ? 'bg-[#07152B] text-white shadow-sm ring-1 ring-[#C9A96E]/35'
                            : 'text-slate-300 hover:bg-white/5 hover:text-white'
                        )
                      }
                    >
                      {({ isActive }) => (
                        <>
                          {isActive && (
                            <span
                              aria-hidden="true"
                              className="absolute bottom-1.5 left-0 top-1.5 w-1 rounded-r-full bg-[#C9A96E]"
                            />
                          )}
                          <Icon
                            className={cn(
                              'h-4 w-4 shrink-0 transition-colors',
                              isActive
                                ? 'text-[#C9A96E]'
                                : 'text-slate-400 group-hover:text-slate-200'
                            )}
                          />
                          <span className="truncate">{item.label}</span>
                        </>
                      )}
                    </NavLink>
                  );
                })}
              </div>
            </div>
          );
        })}
      </nav>

      {/* Role footer */}
      <div className="border-t border-[#C9A96E]/20 bg-[#07152B]/70 p-4">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] text-slate-400">Active Role</span>
          <span className="rounded-full border border-[#C9A96E]/40 bg-[#C9A96E]/15 px-2.5 py-0.5 text-[10px] font-semibold text-[#C9A96E]">
            {formatRoleLabel(role)}
          </span>
        </div>
        <p className="mt-1.5 text-[11px] leading-relaxed text-slate-400">
          {USE_MOCKS ? 'Mock Mode' : 'Supabase Live'} · {school.academicYear}
        </p>
      </div>
    </div>
  );

  return (
    <>
      <aside className="no-print hidden lg:fixed lg:inset-y-0 lg:left-0 lg:z-30 lg:block lg:w-64 lg:border-r lg:border-[#C9A96E]/20">
        {sidebarContent}
      </aside>

      {mobileOpen && (
        <div className="no-print fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-[#07152B]/70 backdrop-blur-[2px]"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-72 max-w-[85vw] shadow-elevated">
            {sidebarContent}
          </aside>
        </div>
      )}
    </>
  );
}
