import React, { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertOctagon, ChevronDown, ChevronRight, Search, ShieldCheck } from 'lucide-react';
import { api } from '@/api/endpoints';
import { formatDateTime } from '@/lib/formatters';
import { getSupabaseClient, USE_MOCKS } from '@/lib/supabase';
import { useAppStore } from '@/store/appStore';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { TableSkeleton } from '@/components/ui/skeleton';
import { EmptyState, ErrorState } from '@/components/ui/states';

export function AuditTrailPage() {
  const queryClient = useQueryClient();
  const { schoolId, role } = useAppStore();
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [wfFilter, setWfFilter] = useState('all');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const { data: logs, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['audit-logs', schoolId, role, search, roleFilter, wfFilter],
    queryFn: () =>
      api.getAuditLogs({
        schoolId,
        search,
        role: roleFilter,
        workflowEvent: wfFilter,
        viewerRole: role,
      }),
  });

  // Realtime INSERT + UPDATE subscription on audit_logs
  useEffect(() => {
    if (USE_MOCKS) return;

    const client = getSupabaseClient();
    const channel = client
      .channel(`audit-logs-live-${schoolId}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'audit_logs',
          filter: `school_id=eq.${schoolId}`,
        },
        () => {
          void queryClient.invalidateQueries({ queryKey: ['audit-logs', schoolId] });
        }
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'audit_logs',
          filter: `school_id=eq.${schoolId}`,
        },
        () => {
          void queryClient.invalidateQueries({ queryKey: ['audit-logs', schoolId] });
        }
      )
      .subscribe();

    return () => {
      void client.removeChannel(channel);
    };
  }, [schoolId, queryClient]);

  const list = logs ?? [];

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-serif text-2xl font-semibold text-[#0B1F3A]">Audit Trail</h1>
          <p className="mt-0.5 text-xs text-slate-500">
            Immutable, append-only audit log of user approvals, workflow outputs, and security events
          </p>
        </div>
        <Badge variant={role === 'PRINCIPAL' ? 'gold' : role === 'FINANCE_MANAGER' ? 'teal' : 'slate'}>
          {role === 'PRINCIPAL'
            ? 'PRINCIPAL · Full Read-Only Governance Audit'
            : role === 'FINANCE_MANAGER'
              ? 'FINANCE MANAGER · Financial Audit Scope Only'
              : 'SYSTEM ADMIN · Technical Execution & Error Logs Only'}
        </Badge>
      </div>

      {/* Filters */}
      <Card>
        <CardContent className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search user, action, or entity..."
              className="pl-8 text-xs"
            />
          </div>

          <Select value={roleFilter} onValueChange={setRoleFilter}>
            <SelectTrigger className="text-xs">
              <SelectValue placeholder="All Roles" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Roles</SelectItem>
              <SelectItem value="PRINCIPAL">Principal</SelectItem>
              <SelectItem value="FINANCE_MANAGER">Finance Manager</SelectItem>
              <SelectItem value="SCHOOL_ADMIN">School Admin</SelectItem>
              <SelectItem value="SYSTEM_ADMIN">System Admin</SelectItem>
              <SelectItem value="Automation">Automation (n8n)</SelectItem>
            </SelectContent>
          </Select>

          <Select value={wfFilter} onValueChange={setWfFilter}>
            <SelectTrigger className="text-xs">
              <SelectValue placeholder="All Workflow Events" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Workflow Events</SelectItem>
              <SelectItem value="WF01">WF01 · Fee Import</SelectItem>
              <SelectItem value="WF02">WF02 · Reconciliation</SelectItem>
              <SelectItem value="WF03">WF03 · Collection Analysis</SelectItem>
              <SelectItem value="WF04">WF04 · Reminders</SelectItem>
              <SelectItem value="WF05">WF05 · Payment Update</SelectItem>
              <SelectItem value="WF06">WF06 · Daily Report</SelectItem>
              <SelectItem value="WORKFLOW_EXCEPTION">WF07 · Exceptions</SelectItem>
            </SelectContent>
          </Select>
        </CardContent>
      </Card>

      <Card>
        {isLoading ? (
          <TableSkeleton rows={6} />
        ) : isError ? (
          <div className="p-4">
            <ErrorState
              title="Unable to load Audit Trail"
              message={error instanceof Error ? error.message : undefined}
              onRetry={() => refetch()}
            />
          </div>
        ) : list.length === 0 ? (
          <div className="p-4">
            <EmptyState
              title="No audit events found"
              description="Perform an action in the workspace or clear your filters."
              icon={ShieldCheck}
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-[#F5F7FA]/70 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <th className="w-8 px-3 py-3" />
                  <th className="px-3 py-3">Timestamp</th>
                  <th className="px-3 py-3">User &amp; Role</th>
                  <th className="px-3 py-3">Action</th>
                  <th className="px-3 py-3">Entity</th>
                  <th className="px-4 py-3 text-right">Workflow / Node</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {list.map((entry) => {
                  const isOpen = expandedId === entry.id;
                  const isException = entry.action === 'WORKFLOW_EXCEPTION';
                  const failedNode =
                    typeof entry.details?.failed_node === 'string'
                      ? entry.details.failed_node
                      : null;
                  const errorMsg =
                    typeof entry.details?.error === 'string' ? entry.details.error : null;

                  return (
                    <React.Fragment key={entry.id}>
                      <tr
                        onClick={() => setExpandedId(isOpen ? null : entry.id)}
                        className={`cursor-pointer ${
                          isException
                            ? 'border-l-4 border-l-rose-600 bg-rose-50/90 hover:bg-rose-100/70'
                            : 'hover:bg-[#F5F7FA]'
                        }`}
                      >
                        <td className="px-3 py-3 text-slate-400">
                          {isOpen ? (
                            <ChevronDown className="h-3.5 w-3.5" />
                          ) : (
                            <ChevronRight className="h-3.5 w-3.5" />
                          )}
                        </td>
                        <td className="px-3 py-3 tabular-nums text-slate-600">
                          {formatDateTime(entry.timestamp)}
                        </td>
                        <td className="px-3 py-3">
                          <span className="font-semibold text-[#0B1F3A]">{entry.userName}</span>
                          <span className="ml-1.5 text-[11px] text-slate-400">
                            ({entry.userRole})
                          </span>
                        </td>
                        <td className="px-3 py-3">
                          <div className="flex items-center gap-1.5">
                            {isException && (
                              <AlertOctagon className="h-3.5 w-3.5 shrink-0 text-rose-600" />
                            )}
                            <span
                              className={`font-mono text-[11px] font-medium ${
                                isException ? 'font-semibold text-rose-800' : 'text-[#0B1F3A]'
                              }`}
                            >
                              {entry.action}
                            </span>
                          </div>
                          {isException && errorMsg && (
                            <p className="mt-0.5 text-[11px] text-rose-700">{errorMsg}</p>
                          )}
                        </td>
                        <td className="px-3 py-3 text-slate-600">
                          {entry.entityType} ·{' '}
                          <span className="font-mono text-[11px]">
                            {entry.entityId.slice(0, 14)}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right">
                          {isException ? (
                            <Badge variant="rose">
                              {failedNode ? `Node: ${failedNode}` : 'WF07 Exception'}
                            </Badge>
                          ) : entry.workflowEvent ? (
                            <Badge variant="gold">{entry.workflowEvent}</Badge>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                      </tr>
                      {isOpen && (
                        <tr className="bg-[#07152B] text-slate-100">
                          <td colSpan={6} className="px-6 py-4">
                            <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#C9A96E]">
                              Event Metadata JSON
                            </p>
                            <pre className="overflow-x-auto font-mono text-[11px] leading-relaxed text-teal-200">
                              {JSON.stringify(entry.details, null, 2)}
                            </pre>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
