import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Loader2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { operationsApi } from '@/api/operationsApi';
import { useWorkflowRunTracker } from '@/hooks/useWorkflowRunTracker';
import { formatDateTime, formatDurationMs } from '@/lib/formatters';
import { getSupabaseClient, USE_MOCKS } from '@/lib/supabase';
import { useAppStore } from '@/store/appStore';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { TableSkeleton } from '@/components/ui/skeleton';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useToast } from '@/components/ui/toast';

export function WorkflowsPage() {
  const queryClient = useQueryClient();
  const { user, role, schoolId } = useAppStore();
  const { toast } = useToast();

  const [activeTab, setActiveTab] = useState<'runs' | 'audit'>('runs');
  const [expandedRunId, setExpandedRunId] = useState<string | null>(null);
  const [watchdogRunId, setWatchdogRunId] = useState<string | null>(null);

  const watchdogTracker = useWorkflowRunTracker(watchdogRunId, {
    onSuccess: () => setWatchdogRunId(null),
    onError: () => setWatchdogRunId(null),
  });

  const watchdogMutation = useMutation({
    mutationFn: () =>
      operationsApi.triggerWf07Watchdog(
        { userId: user.id, userName: user.name, userRole: role, userEmail: user.email },
        schoolId
      ),
    onSuccess: (res) => {
      setWatchdogRunId(res.runId);
      toast({
        variant: 'info',
        title: 'Watchdog Sweep Triggered (WF07)',
        description: `Scanning stale runs (> 15 mins) & system exceptions (${res.batchId})...`,
      });
    },
    onError: (err) => {
      toast({
        variant: 'error',
        title: 'WF07 Watchdog Failed',
        description: err instanceof Error ? err.message : 'Unable to trigger WF07.',
      });
    },
  });

  const {
    data: runs = [],
    isLoading,
    isFetching,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: ['workflow-runs', schoolId],
    queryFn: () => operationsApi.getLiveWorkflowRuns(schoolId),
  });

  const { data: auditLogs = [], isLoading: loadingAudit } = useQuery({
    queryKey: ['audit-logs', schoolId],
    queryFn: () => operationsApi.getLiveAuditLogs(schoolId),
  });

  useEffect(() => {
    if (USE_MOCKS) return;
    const client = getSupabaseClient();
    const channel = client
      .channel(`workflow-monitor-${schoolId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'workflow_runs', filter: `school_id=eq.${schoolId}` },
        () => {
          void queryClient.invalidateQueries({ queryKey: ['workflow-runs', schoolId] });
        }
      )
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'audit_logs', filter: `school_id=eq.${schoolId}` },
        () => {
          void queryClient.invalidateQueries({ queryKey: ['audit-logs', schoolId] });
        }
      )
      .subscribe();

    return () => {
      void client.removeChannel(channel);
    };
  }, [schoolId, queryClient]);

  const succeededCount = runs.filter((r) => r.status === 'success').length;
  const failedCount = runs.filter((r) => r.status === 'failed' || r.status === 'timed_out').length;
  const runningCount = runs.filter((r) => r.status === 'running').length;

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-serif text-2xl font-semibold text-[#0B1F3A]">
            Automation &amp; Audit Monitor
          </h1>
          <p className="mt-0.5 text-xs text-slate-500">
            Live n8n workflow executions (`WF01`–`WF07`), JSON `output_summary` inspector, WF07 watchdog, and immutable `audit_logs`
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => refetch()}
            disabled={isFetching}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
          <Button
            variant="gold"
            size="sm"
            disabled={watchdogMutation.isPending || watchdogTracker.isTracking}
            onClick={() => watchdogMutation.mutate()}
          >
            {watchdogMutation.isPending || watchdogTracker.isTracking ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <ShieldAlert className="h-3.5 w-3.5" />
            )}
            {watchdogTracker.isTracking
              ? `Scanning (${watchdogTracker.elapsedSeconds}s)`
              : 'Run Watchdog Sweep (WF07)'}
          </Button>
        </div>
      </div>

      {/* Run Summary Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-500">Succeeded Runs</p>
            <p className="font-kpi mt-1 text-xl font-semibold tabular-nums text-[#0F766E]">
              {succeededCount}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-500">Queued / Running</p>
            <p className="font-kpi mt-1 text-xl font-semibold tabular-nums text-amber-700">
              {runningCount}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-500">Failed Runs</p>
            <p className="font-kpi mt-1 text-xl font-semibold tabular-nums text-rose-700">
              {failedCount}
            </p>
          </CardContent>
        </Card>
      </div>

      <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as 'runs' | 'audit')}>
        <TabsList>
          <TabsTrigger value="runs">
            <Activity className="mr-1.5 h-3.5 w-3.5" /> Workflow Executions ({runs.length})
          </TabsTrigger>
          <TabsTrigger value="audit">
            <ShieldCheck className="mr-1.5 h-3.5 w-3.5" /> Immutable Audit Feed ({auditLogs.length})
          </TabsTrigger>
        </TabsList>
      </Tabs>

      {activeTab === 'runs' ? (
        <Card>
          <CardHeader>
            <CardTitle>Live Workflow Runs</CardTitle>
            <CardDescription>
              Ordered by `started_at DESC` · Click any row to inspect JSON `output_summary` &amp; `error_message`
            </CardDescription>
          </CardHeader>
          <CardContent>
            {isLoading ? (
              <TableSkeleton rows={6} />
            ) : isError ? (
              <ErrorState
                title="Unable to load workflow runs"
                message={error instanceof Error ? error.message : undefined}
                onRetry={() => refetch()}
              />
            ) : runs.length === 0 ? (
              <EmptyState
                title="No workflow runs recorded yet"
                description="Trigger WF01–WF07 from any operations screen or click Run Watchdog Sweep (WF07)."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-100 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      <th className="w-8 py-2.5 pr-2" />
                      <th className="py-2.5 pr-4">Workflow</th>
                      <th className="py-2.5 pr-4">Batch / Run ID</th>
                      <th className="py-2.5 pr-4">Status</th>
                      <th className="py-2.5 pr-4">Started</th>
                      <th className="py-2.5 pr-4">Duration</th>
                      <th className="py-2.5">Summary / Error</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {runs.map((run) => {
                      const isExpanded = expandedRunId === run.id;
                      const summaryJson = run.outputSummary ?? run.resultPayload;
                      return (
                        <React.Fragment key={run.id}>
                          <tr
                            className="cursor-pointer hover:bg-[#F5F7FA]/70"
                            onClick={() => setExpandedRunId(isExpanded ? null : run.id)}
                          >
                            <td className="py-3 pr-2 text-slate-400">
                              {isExpanded ? (
                                <ChevronDown className="h-4 w-4" />
                              ) : (
                                <ChevronRight className="h-4 w-4" />
                              )}
                            </td>
                            <td className="py-3 pr-4 font-medium text-[#0B1F3A]">
                              <span className="mr-1.5 rounded bg-[#0B1F3A]/5 px-1.5 py-0.5 text-[10px] font-semibold text-[#0B1F3A]">
                                {run.workflowCode}
                              </span>
                              {run.workflowName}
                            </td>
                            <td className="py-3 pr-4 font-mono text-[11px] text-slate-500">
                              {run.referenceId}
                            </td>
                            <td className="py-3 pr-4">
                              {run.status === 'success' && (
                                <Badge variant="teal">
                                  <CheckCircle2 className="h-3 w-3" /> succeeded
                                </Badge>
                              )}
                              {run.status === 'running' && (
                                <Badge variant="amber">
                                  <Clock className="h-3 w-3 animate-spin" /> running
                                </Badge>
                              )}
                              {(run.status === 'failed' || run.status === 'timed_out') && (
                                <Badge variant="rose">
                                  <XCircle className="h-3 w-3" /> failed
                                </Badge>
                              )}
                            </td>
                            <td className="py-3 pr-4 tabular-nums text-slate-500">
                              {formatDateTime(run.startedAt)}
                            </td>
                            <td className="py-3 pr-4 tabular-nums text-slate-600">
                              {formatDurationMs(run.durationMs)}
                            </td>
                            <td className="py-3 text-slate-600">
                              {run.errorMessage ? (
                                <span className="font-medium text-rose-700">
                                  {run.errorMessage}
                                </span>
                              ) : (
                                run.summary
                              )}
                            </td>
                          </tr>

                          {isExpanded && (
                            <tr className="bg-[#0B1F3A]/[0.02]">
                              <td colSpan={7} className="px-6 py-4">
                                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                                  <div>
                                    <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                                      output_summary (JSON)
                                    </p>
                                    <pre className="max-h-56 overflow-auto rounded-xl border border-slate-200 bg-white p-3 font-mono text-[11px] text-[#0B1F3A]">
                                      {JSON.stringify(summaryJson ?? {}, null, 2)}
                                    </pre>
                                  </div>
                                  <div>
                                    <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                                      Request Payload &amp; Error Message
                                    </p>
                                    {run.errorMessage && (
                                      <div className="mb-2 rounded-lg border border-rose-200 bg-rose-50 p-2 text-xs text-rose-800">
                                        <strong>error_message:</strong> {run.errorMessage}
                                      </div>
                                    )}
                                    <pre className="max-h-48 overflow-auto rounded-xl border border-slate-200 bg-white p-3 font-mono text-[11px] text-slate-600">
                                      {JSON.stringify(run.payload ?? {}, null, 2)}
                                    </pre>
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
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>Immutable Audit Logs</CardTitle>
            <CardDescription>
              Append-only governance ledger of approvals, resolutions, and automation events
            </CardDescription>
          </CardHeader>
          <CardContent>
            {loadingAudit ? (
              <TableSkeleton rows={6} />
            ) : auditLogs.length === 0 ? (
              <EmptyState
                title="No audit events recorded"
                description="Approvals, rejections, and alert resolutions appear here."
              />
            ) : (
              <div className="divide-y divide-slate-100">
                {auditLogs.map((log) => (
                  <div
                    key={log.id}
                    className="flex flex-col gap-1 py-3 text-xs sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="default">{log.action}</Badge>
                        <span className="font-semibold text-[#0B1F3A]">{log.userName}</span>
                        <span className="text-slate-400">
                          ({log.entityType} · {log.entityId})
                        </span>
                      </div>
                      <p className="mt-1 font-mono text-[11px] text-slate-500">
                        {JSON.stringify(log.details)}
                      </p>
                    </div>
                    <span className="shrink-0 tabular-nums text-[11px] text-slate-400">
                      {formatDateTime(log.timestamp)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
