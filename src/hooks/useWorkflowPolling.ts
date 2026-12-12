import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/endpoints';
import type { WorkflowRun } from '@/api/types';
import { useToast } from '@/components/ui/toast';
import { getSupabaseClient, USE_MOCKS, type WorkflowRunRow } from '@/lib/supabase';
import { extractWorkflowFailureInfo, mapWorkflowRunRow } from '@/lib/workflowMappers';

export const DEFAULT_WORKFLOW_TIMEOUT_MS = 28_000;

export interface UseWorkflowPollingOptions {
  onSuccess?: (run: WorkflowRun) => void;
  onError?: (run: WorkflowRun) => void;
  onTimeout?: (run: WorkflowRun) => void;
  invalidateKeys?: string[][];
  suppressErrorToast?: boolean;
  /** Milliseconds to wait before surfacing a non-blocking timeout diagnostic (default 28000ms). */
  timeoutMs?: number;
}

export function getWorkflowTimeoutDiagnostic(
  run: WorkflowRun | null,
  runId: string,
  timeoutMs = DEFAULT_WORKFLOW_TIMEOUT_MS
): string {
  const secs = Math.max(1, Math.round(timeoutMs / 1000));
  const rawState = run?.rawStatus ?? 'PENDING';
  const wfLabel = run?.rawWorkflowName || run?.workflowCode || 'Workflow';
  return `${wfLabel} (${runId.slice(0, 8).toUpperCase()}) stayed ${rawState} after ${secs}s. n8n webhook did not call back — verify the n8n workflow is active and pg_net trigger URL is reachable, or inspect Workflow Monitor.`;
}

export function buildTimedOutWorkflowRun(
  run: WorkflowRun | null,
  runId: string,
  timeoutMs = DEFAULT_WORKFLOW_TIMEOUT_MS
): WorkflowRun {
  const diagnostic = getWorkflowTimeoutDiagnostic(run, runId, timeoutMs);
  return {
    id: run?.id ?? runId,
    workflowCode: run?.workflowCode ?? 'WF01',
    workflowName: run?.workflowName ?? 'Workflow Execution',
    status: 'timed_out',
    referenceId: run?.referenceId ?? runId.slice(0, 8).toUpperCase(),
    triggeredBy: run?.triggeredBy ?? 'System',
    startedAt: run?.startedAt ?? new Date().toISOString(),
    completedAt: null,
    durationMs: timeoutMs,
    errorMessage: diagnostic,
    summary: diagnostic,
    steps: run?.steps ?? [],
    schoolId: run?.schoolId,
    rawWorkflowName: run?.rawWorkflowName,
    rawStatus: run?.rawStatus ?? 'PENDING',
    payload: run?.payload,
    resultPayload: run?.resultPayload ?? null,
    executedAt: run?.executedAt,
  };
}

const DEFAULT_INVALIDATE_KEYS: string[][] = [
  ['dashboard'],
  ['students'],
  ['student'],
  ['reconciliation'],
  ['intelligence'],
  ['reminders'],
  ['workflow-runs'],
  ['audit-logs'],
  ['reports'],
  ['exceptions-badge'],
];

export function useWorkflowPolling(
  externalRunId?: string | null,
  options?: UseWorkflowPollingOptions
) {
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const [internalRunId, setInternalRunId] = useState<string | null>(null);
  const trackedRunId = externalRunId !== undefined ? externalRunId : internalRunId;

  const [run, setRun] = useState<WorkflowRun | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isTimedOut, setIsTimedOut] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  const optionsRef = useRef(options);
  optionsRef.current = options;

  const handledRunIdRef = useRef<string | null>(null);
  const latestRunRef = useRef<WorkflowRun | null>(null);

  const startTracking = useCallback((runId: string | null) => {
    handledRunIdRef.current = null;
    latestRunRef.current = null;
    setError(null);
    setRun(null);
    setIsTimedOut(false);
    setElapsedSeconds(0);
    setInternalRunId(runId);
  }, []);

  const reset = useCallback(() => {
    handledRunIdRef.current = null;
    latestRunRef.current = null;
    setError(null);
    setRun(null);
    setIsTimedOut(false);
    setElapsedSeconds(0);
    setInternalRunId(null);
  }, []);

  useEffect(() => {
    if (!trackedRunId) {
      setRun(null);
      setError(null);
      setIsTimedOut(false);
      setElapsedSeconds(0);
      handledRunIdRef.current = null;
      latestRunRef.current = null;
      return;
    }

    handledRunIdRef.current = null;
    latestRunRef.current = null;
    setError(null);
    setIsTimedOut(false);
    setElapsedSeconds(0);

    const startedAtMs = Date.now();
    const timeoutMs =
      optionsRef.current?.timeoutMs ?? DEFAULT_WORKFLOW_TIMEOUT_MS;

    let cancelled = false;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let elapsedTimer: ReturnType<typeof setInterval> | null = null;
    let timeoutTimer: ReturnType<typeof setTimeout> | null = null;
    let channel: ReturnType<ReturnType<typeof getSupabaseClient>['channel']> | null = null;

    const stopTimers = () => {
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
      if (elapsedTimer) {
        clearInterval(elapsedTimer);
        elapsedTimer = null;
      }
      if (timeoutTimer) {
        clearTimeout(timeoutTimer);
        timeoutTimer = null;
      }
    };

    const finalize = (mapped: WorkflowRun) => {
      if (cancelled) return;
      latestRunRef.current = mapped;
      setRun(mapped);

      const isTerminal =
        mapped.rawStatus === 'COMPLETED' ||
        mapped.rawStatus === 'FAILED' ||
        mapped.status === 'success' ||
        mapped.status === 'failed' ||
        mapped.status === 'timed_out';

      if (!isTerminal) return;
      if (handledRunIdRef.current === mapped.id) return;
      handledRunIdRef.current = mapped.id;

      setIsTimedOut(false);
      stopTimers();

      if (channel && !USE_MOCKS) {
        const client = getSupabaseClient();
        void client.removeChannel(channel);
        channel = null;
      }

      const keys = optionsRef.current?.invalidateKeys ?? DEFAULT_INVALIDATE_KEYS;
      keys.forEach((k) => {
        void queryClient.invalidateQueries({ queryKey: k });
      });

      const failed = mapped.rawStatus === 'FAILED' || mapped.status === 'failed' || mapped.status === 'timed_out';
      if (failed) {
        const { error: errMsg, failedNode } = extractWorkflowFailureInfo(mapped.resultPayload);
        const displayMsg = failedNode ? `${errMsg} (Node: ${failedNode})` : (mapped.errorMessage ?? errMsg);
        setError(displayMsg);

        if (!optionsRef.current?.suppressErrorToast) {
          toast({
            variant: 'error',
            title: `${mapped.workflowCode} Failed${failedNode ? ` · ${failedNode}` : ''}`,
            description: errMsg,
          });
        }
        optionsRef.current?.onError?.(mapped);
      } else {
        setError(null);
        optionsRef.current?.onSuccess?.(mapped);
      }
    };

    const fetchLatest = async () => {
      try {
        if (USE_MOCKS) {
          const mockRun = await api.getWorkflowRunById(trackedRunId);
          finalize(mockRun);
          return;
        }
        const client = getSupabaseClient();
        const { data, error: selectErr } = await client
          .from('workflow_runs')
          .select('*')
          .eq('id', trackedRunId)
          .maybeSingle();

        if (selectErr) {
          if (!cancelled) setError(selectErr.message);
          return;
        }
        if (data) {
          finalize(mapWorkflowRunRow(data as WorkflowRunRow));
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to poll workflow status');
        }
      }
    };

    // Initial fetch immediately
    void fetchLatest();

    const handleVisibilityChange = () => {
      if (
        !cancelled &&
        handledRunIdRef.current !== trackedRunId &&
        typeof document !== 'undefined' &&
        document.visibilityState === 'visible'
      ) {
        void fetchLatest();
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }

    // Realtime subscription for Supabase Direct mode
    if (!USE_MOCKS) {
      const client = getSupabaseClient();
      channel = client
        .channel(`workflow-run-${trackedRunId}`)
        .on(
          'postgres_changes',
          {
            event: 'UPDATE',
            schema: 'public',
            table: 'workflow_runs',
            filter: `id=eq.${trackedRunId}`,
          },
          (payload) => {
            const updatedRow = payload.new as WorkflowRunRow;
            if (updatedRow) {
              finalize(mapWorkflowRunRow(updatedRow));
            }
          }
        )
        .subscribe();
    }

    // 2-second polling fallback while active in case WebSockets drop or updates arrive before subscription completes
    pollTimer = setInterval(() => {
      if (handledRunIdRef.current !== trackedRunId) {
        void fetchLatest();
      }
    }, 2000);

    // 1-second elapsed counter for live status feedback
    elapsedTimer = setInterval(() => {
      if (!cancelled) {
        setElapsedSeconds(Math.floor((Date.now() - startedAtMs) / 1000));
      }
    }, 1000);

    // Timeout guard so UI never hangs indefinitely if pg_net / n8n does not call back
    if (timeoutMs > 0 && Number.isFinite(timeoutMs)) {
      timeoutTimer = setTimeout(() => {
        if (cancelled || handledRunIdRef.current === trackedRunId) return;

        // Stop active polling timers, but keep Realtime channel open in case a late callback arrives
        if (pollTimer) {
          clearInterval(pollTimer);
          pollTimer = null;
        }
        if (elapsedTimer) {
          clearInterval(elapsedTimer);
          elapsedTimer = null;
        }

        const timedOutRun = buildTimedOutWorkflowRun(
          latestRunRef.current,
          trackedRunId,
          timeoutMs
        );
        const diagnostic = timedOutRun.errorMessage ?? 'Workflow timed out.';
        setIsTimedOut(true);
        setRun(timedOutRun);
        setError(diagnostic);

        void queryClient.invalidateQueries({ queryKey: ['workflow-runs'] });

        if (!optionsRef.current?.suppressErrorToast) {
          toast({
            variant: 'error',
            title: `${timedOutRun.workflowCode} No Response (${Math.round(timeoutMs / 1000)}s)`,
            description: diagnostic,
          });
        }

        optionsRef.current?.onTimeout?.(timedOutRun);
        optionsRef.current?.onError?.(timedOutRun);
      }, timeoutMs);
    }

    return () => {
      cancelled = true;
      stopTimers();
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
      if (channel && !USE_MOCKS) {
        const client = getSupabaseClient();
        void client.removeChannel(channel);
      }
    };
  }, [trackedRunId, queryClient, toast]);

  const isCompleted =
    run?.rawStatus === 'COMPLETED' || run?.status === 'success';
  const isFailed =
    run?.rawStatus === 'FAILED' ||
    run?.status === 'failed' ||
    run?.status === 'timed_out' ||
    isTimedOut;
  const isRunning = Boolean(trackedRunId) && !isCompleted && !isFailed;

  const statusMessage = !trackedRunId
    ? null
    : isTimedOut
      ? error ?? 'Workflow timed out waiting for n8n response.'
      : isCompleted
        ? run?.summary ?? 'Completed successfully.'
        : isFailed
          ? error ?? run?.errorMessage ?? 'Workflow execution failed.'
          : run?.rawStatus === 'RUNNING'
            ? `Executing in n8n (${elapsedSeconds}s)...`
            : `Queued in workflow_runs (${elapsedSeconds}s) · waiting for n8n...`;

  return {
    run,
    data: run,
    isRunning,
    isCompleted,
    isFailed,
    isTimedOut,
    elapsedSeconds,
    statusMessage,
    error,
    startTracking,
    reset,
  };
}
