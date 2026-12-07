import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import { api } from '@/api/endpoints';
import type { WorkflowRun } from '@/api/types';
import { useWorkflowPolling } from '@/hooks/useWorkflowPolling';
import { formatDateTime } from '@/lib/formatters';
import { hasPermission } from '@/lib/rbac';
import { getSupabaseClient, USE_MOCKS } from '@/lib/supabase';
import { useAppStore } from '@/store/appStore';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { TableSkeleton } from '@/components/ui/skeleton';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { useToast } from '@/components/ui/toast';

export function WorkflowsPage() {
  const queryClient = useQueryClient();
  const { user, role, schoolId } = useAppStore();
  const { toast } = useToast();
  const [expandedRunId, setExpandedRunId] = useState<string | null>(null);
  const [scanRunId, setScanRunId] = useState<string | null>(null);
  const canRetry = hasPermission(role, 'workflows.retry');
  const canConfigureSystem = hasPermission(role, 'system.configure');
  const canManageCredentials = hasPermission(role, 'credentials.manage');

  const scanPolling = useWorkflowPolling(scanRunId, {
    onSuccess: (run) => {
      setScanRunId(null);
      void queryClient.invalidateQueries({ queryKey: ['workflow-runs', schoolId] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      void queryClient.invalidateQueries({ queryKey: ['audit-logs'] });
      toast({
        variant: 'success',
        title: 'Exception Scan Completed (WF07)',
        description: run.summary,
      });
    },
    onError: () => {
      // Keep banner visible until dismissed
    },
  });

  const scanMutation = useMutation({
    mutationFn: () =>
      api.runExceptionScan(
        { userId: user.id, userName: user.name, userRole: role, userEmail: user.email },
        schoolId
      ),
    onSuccess: (res) => {
      setScanRunId(res.runId);
      toast({
        variant: 'info',
        title: 'Exception Scan Triggered (WF07)',
        description: 'Scanning unmatched/duplicate reconciliations and failed runs...',
      });
    },
    onError: (err) => {
      toast({
        variant: 'error',
        title: 'Exception Scan Failed',
        description: err instanceof Error ? err.message : 'Unable to trigger WF07',
      });
    },
  });

  const { data: runs, isLoading, isFetching, isError, error, refetch } = useQuery({
    queryKey: ['workflow-runs', schoolId],
    queryFn: () => api.getWorkflowRuns(schoolId),
  });

  // Realtime INSERT + UPDATE subscription on workflow_runs
  useEffect(() => {
    if (USE_MOCKS) return;

    const client = getSupabaseClient();
    const channel = client
      .channel(`workflow-runs-monitor-${schoolId}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'workflow_runs',
          filter: `school_id=eq.${schoolId}`,
        },
        () => {
          void queryClient.invalidateQueries({ queryKey: ['workflow-runs', schoolId] });
        }
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'workflow_runs',
          filter: `school_id=eq.${schoolId}`,
        },
        () => {
          void queryClient.invalidateQueries({ queryKey: ['workflow-runs', schoolId] });
        }
      )
      .subscribe();

    return () => {
      void client.removeChannel(channel);
    };
  }, [schoolId, queryClient]);

  const retryMutation = useMutation({
    mutationFn: (run: WorkflowRun) =>
      api.retryWorkflowRun(
        run,
        { userId: user.id, userName: user.name, userRole: role, userEmail: user.email },
        schoolId
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['workflow-runs', schoolId] });
      toast({
        variant: 'info',
        title: 'Workflow Retry Queued',
        description: 'Inserted new PENDING run; live updates stream via Supabase Realtime.',
      });
    },
    onError: (err) => {
      toast({
        variant: 'error',
        title: 'Retry Failed',
        description: err instanceof Error ? err.message : 'Unable to retry run.',
      });
    },
  });

  const list = runs ?? [];
  const hasRunning = list.some(
    (r) => r.rawStatus === 'PENDING' || r.rawStatus === 'RUNNING' || r.status === 'running'
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-serif text-2xl font-semibold text-[#0B1F3A]">
            Workflow Monitor
          </h1>
          <p className="mt-0.5 text-xs text-slate-500">
            n8n automation runs (WF01–WF07) ·{' '}
            {hasRunning ? 'Live runs active (Realtime connected)' : 'Realtime subscribed'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {role === 'PRINCIPAL' && (
            <Badge variant="gold">PRINCIPAL · Monitor Only</Badge>
          )}
          {role === 'FINANCE_MANAGER' && (
            <Badge variant="teal">FINANCE MANAGER · Monitor Only (Retries: System Admin)</Badge>
          )}
          {role === 'SYSTEM_ADMIN' && (
            <Badge variant="slate">SYSTEM ADMIN · Technical Operations &amp; Retry</Badge>
          )}
          <Button
            variant="gold"
            size="sm"
            disabled={scanMutation.isPending || scanPolling.isRunning}
            onClick={() => scanMutation.mutate()}
          >
            <ShieldAlert className="h-3.5 w-3.5" />
            {scanPolling.isRunning ? 'Scanning WF07...' : 'Run Exception Scan (WF07)'}
          </Button>
          <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching}>
            <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
        </div>
      </div>

      {(canConfigureSystem || canManageCredentials) && (
        <Card className="border-[#0B1F3A]/15 bg-[#F5F7FA]/80">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm text-[#0B1F3A]">
              System Administration &amp; Integration Health
            </CardTitle>
            <CardDescription className="text-xs">
              Least-privilege IT boundary: Technical retries &amp; webhook health only — no payment approvals, fee edits, or reminder dispatches.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid grid-cols-1 gap-3 pt-1 text-xs sm:grid-cols-3">
            <div className="rounded-xl border border-slate-200 bg-white p-3">
              <p className="font-semibold text-[#0B1F3A]">n8n Dispatch Mode</p>
              <p className="mt-1 text-slate-600">PostgreSQL pg_net async webhook queue (WF01–WF07)</p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3">
              <p className="font-semibold text-[#0B1F3A]">Workflow Recovery (`workflows.retry`)</p>
              <p className="mt-1 text-slate-600">
                Restricted to FAILED runs via `_system_retry` tag + immutable audit entry
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3">
              <p className="font-semibold text-[#0B1F3A]">Credentials &amp; Config Boundary</p>
              <p className="mt-1 text-slate-600">
                Secrets stay isolated in Supabase Vault &amp; n8n Cloud credentials (zero client exposure)
              </p>
            </div>
          </CardContent>
        </Card>
      )}

      {(scanPolling.isRunning || scanPolling.isTimedOut || scanPolling.isFailed) &&
        (scanPolling.error || scanPolling.statusMessage) && (
          <div
            className={`flex items-center justify-between gap-3 rounded-[14px] border px-4 py-2.5 text-xs ${
              scanPolling.isTimedOut || scanPolling.isFailed
                ? 'border-rose-200 bg-rose-50 text-rose-800'
                : 'border-[#C9A96E] bg-[#F6EFE2]/60 text-[#0B1F3A]'
            }`}
          >
            <span className="flex items-center gap-2">
              {scanPolling.error || scanPolling.statusMessage}
            </span>
            {(scanPolling.isTimedOut || scanPolling.isFailed) && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  scanPolling.reset();
                  setScanRunId(null);
                }}
              >
                Dismiss
              </Button>
            )}
          </div>
        )}

      <Card>
        <CardHeader>
          <CardTitle>Execution History</CardTitle>
          <CardDescription>
            Click any run to expand and inspect <code>payload</code> and <code>result_payload</code>{' '}
            JSON (including WF07 error details)
          </CardDescription>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <TableSkeleton rows={6} />
          ) : isError ? (
            <ErrorState
              title="Unable to load Workflow Monitor"
              message={error instanceof Error ? error.message : undefined}
              onRetry={() => refetch()}
            />
          ) : list.length === 0 ? (
            <EmptyState
              title="No workflow runs recorded"
              description="Trigger a fee import, bank import, collection analysis, or daily report to see live executions here."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    <th className="w-8 py-3 pr-2" />
                    <th className="py-3 pr-3">Workflow</th>
                    <th className="py-3 pr-3">Run ID</th>
                    <th className="py-3 pr-3">Status</th>
                    <th className="py-3 pr-3">Executed At</th>
                    <th className="py-3 pr-3">Triggered By</th>
                    <th className="py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {list.map((run) => {
                    const isOpen = expandedRunId === run.id;
                    const dbStatus =
                      run.rawStatus ??
                      (run.status === 'success'
                        ? 'COMPLETED'
                        : run.status === 'failed' || run.status === 'timed_out'
                          ? 'FAILED'
                          : 'RUNNING');
                    const isFailed = dbStatus === 'FAILED';

                    return (
                      <React.Fragment key={run.id}>
                        <tr
                          onClick={() => setExpandedRunId(isOpen ? null : run.id)}
                          className={`cursor-pointer hover:bg-[#F5F7FA] ${
                            isFailed ? 'bg-rose-50/40' : ''
                          }`}
                        >
                          <td className="py-3 pr-2 text-slate-400">
                            {isOpen ? (
                              <ChevronDown className="h-3.5 w-3.5" />
                            ) : (
                              <ChevronRight className="h-3.5 w-3.5" />
                            )}
                          </td>
                          <td className="py-3 pr-3 font-medium text-[#0B1F3A]">
                            <span className="mr-1.5 rounded bg-[#0B1F3A]/5 px-1.5 py-0.5 text-[10px] font-semibold">
                              {run.workflowCode}
                            </span>
                            {run.rawWorkflowName ?? run.workflowName}
                          </td>
                          <td className="py-3 pr-3 font-mono text-[11px] text-slate-500">
                            {run.referenceId}
                          </td>
                          <td className="py-3 pr-3">
                            {dbStatus === 'COMPLETED' && (
                              <Badge variant="teal">
                                <CheckCircle2 className="h-3 w-3" /> COMPLETED
                              </Badge>
                            )}
                            {(dbStatus === 'PENDING' || dbStatus === 'RUNNING') && (
                              <Badge variant="amber">
                                <Clock className="h-3 w-3 animate-spin" /> {dbStatus}
                              </Badge>
                            )}
                            {dbStatus === 'FAILED' && (
                              <Badge variant="rose">
                                <XCircle className="h-3 w-3" /> FAILED
                              </Badge>
                            )}
                          </td>
                          <td className="py-3 pr-3 tabular-nums text-slate-600">
                            {formatDateTime(run.executedAt ?? run.startedAt)}
                          </td>
                          <td className="py-3 pr-3 text-slate-600">{run.triggeredBy}</td>
                          <td
                            className="py-3 text-right"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {isFailed && canRetry && (
                              <Button
                                variant="gold"
                                size="sm"
                                disabled={retryMutation.isPending}
                                onClick={() => retryMutation.mutate(run)}
                              >
                                <RotateCcw className="h-3.5 w-3.5" />
                                Retry Failed Run
                              </Button>
                            )}
                          </td>
                        </tr>

                        {isOpen && (
                          <tr className="bg-[#07152B] text-slate-100">
                            <td colSpan={7} className="px-6 py-4">
                              <div className="space-y-4">
                                {run.errorMessage && (
                                  <div className="rounded-xl border border-rose-500/40 bg-rose-950/60 p-3 text-xs text-rose-200">
                                    <strong>WF07 Failure Details:</strong> {run.errorMessage}
                                  </div>
                                )}

                                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                                  <div>
                                    <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#C9A96E]">
                                      Input Payload JSON
                                    </p>
                                    <pre className="max-h-64 overflow-auto rounded-lg bg-black/30 p-3 font-mono text-[11px] leading-relaxed text-slate-200">
                                      {JSON.stringify(run.payload ?? {}, null, 2)}
                                    </pre>
                                  </div>
                                  <div>
                                    <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#C9A96E]">
                                      Result Payload JSON
                                    </p>
                                    <pre className="max-h-64 overflow-auto rounded-lg bg-black/30 p-3 font-mono text-[11px] leading-relaxed text-teal-200">
                                      {JSON.stringify(run.resultPayload ?? null, null, 2)}
                                    </pre>
                                  </div>
                                </div>
                              </div>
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
        </CardContent>
      </Card>
    </div>
  );
}
