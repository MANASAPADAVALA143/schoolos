import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { mockAdapter } from '@/api/mockAdapter';
import type { WorkflowRun } from '@/api/types';
import { useToast } from '@/components/ui/toast';
import { getSupabaseClient, USE_MOCKS, type WorkflowRunRow } from '@/lib/supabase';
import { mapWorkflowRunRow } from '@/lib/workflowMappers';

export interface UseWorkflowRunTrackerOptions {
  invalidateKeys?: string[][];
  onSuccess?: (run: WorkflowRun) => void;
  onError?: (run: WorkflowRun) => void;
  suppressToast?: boolean;
  timeoutMs?: number;
}

const DEFAULT_INVALIDATE_KEYS: string[][] = [
  ['dashboard'],
  ['fee-ledger'],
  ['students'],
  ['student'],
  ['reconciliation'],
  ['bank-accounts'],
  ['vendor-payables'],
  ['budgets'],
  ['budget-commitments'],
  ['purchase-requests'],
  ['purchase-orders'],
  ['goods-receipts'],
  ['inventory'],
  ['transport'],
  ['maintenance-requests'],
  ['system-alerts'],
  ['workflow-runs'],
  ['audit-logs'],
  ['exceptions-badge'],
];

function formatOutputSummaryMetrics(summaryObj: Record<string, unknown> | null | undefined): string {
  if (!summaryObj) return 'Execution finished.';
  if (typeof summaryObj.summary === 'string' && summaryObj.summary.trim()) {
    return summaryObj.summary;
  }
  if (typeof summaryObj.message === 'string' && summaryObj.message.trim()) {
    return summaryObj.message;
  }
  const metricPairs = Object.entries(summaryObj)
    .filter(([, v]) => typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean')
    .slice(0, 5)
    .map(([k, v]) => `${k.replace(/_/g, ' ')}: ${String(v)}`);
  return metricPairs.length > 0 ? metricPairs.join(' · ') : 'Workflow execution completed.';
}

export function useWorkflowRunTracker(
  runId: string | null | undefined,
  options?: UseWorkflowRunTrackerOptions
) {
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const [run, setRun] = useState<WorkflowRun | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isTimedOut, setIsTimedOut] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  const optionsRef = useRef(options);
  optionsRef.current = options;
  const terminalHandledRef = useRef<string | null>(null);

  useEffect(() => {
    if (!runId) {
      setRun(null);
      setError(null);
      setIsTimedOut(false);
      setElapsedSeconds(0);
      terminalHandledRef.current = null;
      return;
    }

    let cancelled = false;
    terminalHandledRef.current = null;
    setRun(null);
    setError(null);
    setIsTimedOut(false);
    setElapsedSeconds(0);

    const startedAtMs = Date.now();
    const timeoutMs = optionsRef.current?.timeoutMs ?? 60_000;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let elapsedTimer: ReturnType<typeof setInterval> | null = null;
    let timeoutTimer: ReturnType<typeof setTimeout> | null = null;
    let channel: ReturnType<ReturnType<typeof getSupabaseClient>['channel']> | null = null;

    const cleanup = () => {
      if (pollTimer) clearInterval(pollTimer);
      if (elapsedTimer) clearInterval(elapsedTimer);
      if (timeoutTimer) clearTimeout(timeoutTimer);
      if (channel && !USE_MOCKS) {
        void getSupabaseClient().removeChannel(channel);
      }
      pollTimer = null;
      elapsedTimer = null;
      timeoutTimer = null;
      channel = null;
    };

    const invalidateQueries = () => {
      const keys = optionsRef.current?.invalidateKeys ?? DEFAULT_INVALIDATE_KEYS;
      for (const key of keys) {
        void queryClient.invalidateQueries({ queryKey: key });
      }
    };

    const handleSnapshot = (mapped: WorkflowRun) => {
      if (cancelled) return;
      setRun(mapped);

      if (mapped.status === 'running') {
        return;
      }

      if (terminalHandledRef.current === mapped.id) return;
      terminalHandledRef.current = mapped.id;
      cleanup();
      invalidateQueries();

      if (mapped.status === 'success') {
        if (!optionsRef.current?.suppressToast) {
          toast({
            variant: 'success',
            title: `${mapped.workflowCode} (${mapped.workflowName}) Succeeded`,
            description: formatOutputSummaryMetrics(mapped.outputSummary ?? mapped.resultPayload),
          });
        }
        optionsRef.current?.onSuccess?.(mapped);
      } else if (mapped.status === 'failed') {
        const msg = mapped.errorMessage || mapped.summary || 'Workflow failed.';
        setError(msg);
        if (!optionsRef.current?.suppressToast) {
          toast({
            variant: 'error',
            title: `${mapped.workflowCode} Execution Failed`,
            description: msg,
          });
        }
        optionsRef.current?.onError?.(mapped);
      }
    };

    const fetchLatest = async () => {
      try {
        if (USE_MOCKS) {
          const mockRun = await mockAdapter.getWorkflowRunById(runId);
          handleSnapshot(mockRun);
          return;
        }
        const client = getSupabaseClient();
        const { data, error: queryError } = await client
          .from('workflow_runs')
          .select('*')
          .eq('id', runId)
          .maybeSingle();

        if (queryError) return;
        if (data) {
          handleSnapshot(mapWorkflowRunRow(data as WorkflowRunRow));
        }
      } catch {
        // Keep polling silently if row not yet persisted by n8n
      }
    };

    elapsedTimer = setInterval(() => {
      if (!cancelled) {
        setElapsedSeconds(Math.floor((Date.now() - startedAtMs) / 1000));
      }
    }, 1000);

    timeoutTimer = setTimeout(() => {
      if (cancelled || terminalHandledRef.current === runId) return;
      setIsTimedOut(true);
      cleanup();
      invalidateQueries();
    }, timeoutMs);

    if (!USE_MOCKS) {
      const client = getSupabaseClient();
      channel = client
        .channel(`workflow-run-tracker-${runId}`)
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'workflow_runs',
            filter: `id=eq.${runId}`,
          },
          (payload) => {
            const row = payload.new as WorkflowRunRow | undefined;
            if (row && row.id) {
              handleSnapshot(mapWorkflowRunRow(row));
            }
          }
        )
        .subscribe();
    }

    void fetchLatest();
    pollTimer = setInterval(() => {
      void fetchLatest();
    }, USE_MOCKS ? 600 : 2000);

    return () => {
      cancelled = true;
      cleanup();
    };
  }, [runId, queryClient, toast]);

  const isTracking = Boolean(runId) && !isTimedOut && (run === null || run.status === 'running');

  return {
    run,
    status: run?.status ?? (runId ? 'running' : null),
    outputSummary: run?.outputSummary ?? run?.resultPayload ?? null,
    isTracking,
    isTimedOut,
    elapsedSeconds,
    error,
  };
}
