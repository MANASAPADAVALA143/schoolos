import type { WorkflowRun } from '@/api/types';
import { getSupabaseClient, USE_MOCKS, type WorkflowRunRow } from '@/lib/supabase';
import { extractWorkflowFailureInfo, mapWorkflowRunRow } from '@/lib/workflowMappers';
import { api } from '@/api/endpoints';

export const CSV_BATCH_SIZE = 50;
export const DEFAULT_PER_BATCH_TIMEOUT_MS = 60_000;

/**
 * Computes a dynamic polling timeout based on batch size so larger CSVs
 * do not prematurely trigger timeout warnings in the UI.
 */
export function computeWorkflowTimeoutMs(itemCount: number, minMs = 28_000): number {
  const scaled = Math.max(minMs, Math.min(120_000, itemCount * 500 + 15_000));
  return scaled;
}

/**
 * Splits an array into fixed-size chunks for safe sequential n8n execution.
 */
export function chunkArray<T>(items: readonly T[], chunkSize = CSV_BATCH_SIZE): T[][] {
  if (items.length === 0) return [];
  const size = Math.max(1, Math.floor(chunkSize));
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}

export interface WaitForWorkflowRunOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
  onUpdate?: (run: WorkflowRun) => void;
}

/**
 * Waits for a workflow_runs record to reach a terminal state (COMPLETED / FAILED)
 * using Supabase Realtime + 2s polling fallback + visibilitychange wake recovery.
 */
export function waitForWorkflowRun(
  runId: string,
  options: WaitForWorkflowRunOptions = {}
): Promise<WorkflowRun> {
  const { timeoutMs = DEFAULT_PER_BATCH_TIMEOUT_MS, signal, onUpdate } = options;

  return new Promise<WorkflowRun>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('Batch import cancelled by user.'));
      return;
    }

    let settled = false;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let timeoutTimer: ReturnType<typeof setTimeout> | null = null;
    let channel: ReturnType<ReturnType<typeof getSupabaseClient>['channel']> | null = null;

    const cleanup = () => {
      if (pollTimer) clearInterval(pollTimer);
      if (timeoutTimer) clearTimeout(timeoutTimer);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
      signal?.removeEventListener('abort', handleAbort);
      if (channel && !USE_MOCKS) {
        const client = getSupabaseClient();
        void client.removeChannel(channel);
      }
    };

    const finish = (run: WorkflowRun) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(run);
    };

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const handleAbort = () => {
      fail(new Error('Batch import cancelled by user.'));
    };

    const handleRow = (mapped: WorkflowRun) => {
      if (settled) return;
      onUpdate?.(mapped);

      const isTerminal =
        mapped.rawStatus === 'COMPLETED' ||
        mapped.rawStatus === 'FAILED' ||
        mapped.status === 'success' ||
        mapped.status === 'failed';

      if (!isTerminal) return;

      if (mapped.rawStatus === 'FAILED' || mapped.status === 'failed') {
        const { error: errMsg, failedNode } = extractWorkflowFailureInfo(mapped.resultPayload);
        fail(
          new Error(
            failedNode
              ? `${errMsg} (Node: ${failedNode})`
              : mapped.errorMessage || errMsg
          )
        );
        return;
      }

      finish(mapped);
    };

    const fetchLatest = async () => {
      try {
        if (USE_MOCKS) {
          const mockRun = await api.getWorkflowRunById(runId);
          handleRow(mockRun);
          return;
        }
        const client = getSupabaseClient();
        const { data, error } = await client
          .from('workflow_runs')
          .select('*')
          .eq('id', runId)
          .single();
        if (error || !data) return;
        handleRow(mapWorkflowRunRow(data as WorkflowRunRow));
      } catch {
        // Transient fetch errors will retry on next poll tick
      }
    };

    const handleVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        void fetchLatest();
      }
    };

    signal?.addEventListener('abort', handleAbort, { once: true });
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }

    if (!USE_MOCKS) {
      const client = getSupabaseClient();
      channel = client
        .channel(`batch-run-${runId}`)
        .on(
          'postgres_changes',
          {
            event: 'UPDATE',
            schema: 'public',
            table: 'workflow_runs',
            filter: `id=eq.${runId}`,
          },
          (payload) => {
            const updatedRow = payload.new as WorkflowRunRow;
            if (updatedRow) {
              handleRow(mapWorkflowRunRow(updatedRow));
            }
          }
        )
        .subscribe();
    }

    void fetchLatest();
    pollTimer = setInterval(() => {
      void fetchLatest();
    }, 2000);

    timeoutTimer = setTimeout(() => {
      fail(
        new Error(
          `Batch timed out after ${Math.round(timeoutMs / 1000)}s waiting for n8n completion.`
        )
      );
    }, timeoutMs);
  });
}

export interface BatchExecutionProgress {
  currentBatch: number;
  totalBatches: number;
  processedItems: number;
  totalItems: number;
  completedRunIds: string[];
  failedBatches: Array<{ batchIndex: number; error: string }>;
  aggregatedMetrics: Record<string, number>;
}

const NUMERIC_RESULT_KEYS = [
  'inserted',
  'inserted_count',
  'updated',
  'updated_count',
  'rejected',
  'rejected_count',
  'invoices_upserted',
  'valid_count',
  'processed_count',
  'matched_count',
  'duplicate_count',
  'review_queue_count',
] as const;

/**
 * Sums numeric metrics across sequential workflow batch payloads.
 */
export function accumulateResultMetrics(
  totals: Record<string, number>,
  payload?: Record<string, unknown> | null
): Record<string, number> {
  const next = { ...totals };
  if (!payload) return next;
  for (const key of NUMERIC_RESULT_KEYS) {
    const val = Number(payload[key]);
    if (Number.isFinite(val)) {
      next[key] = (next[key] ?? 0) + val;
    }
  }
  return next;
}

/**
 * Splits items into batches and runs them sequentially so 1,000+ row CSV uploads
 * remain reliable under n8n timeouts, LLM rate limits, and pg_net dispatch caps.
 */
export async function runChunkedWorkflowBatches<TItem>(params: {
  items: readonly TItem[];
  chunkSize?: number;
  perBatchTimeoutMs?: number;
  signal?: AbortSignal;
  triggerBatch: (chunk: TItem[], batchIndex: number, totalBatches: number) => Promise<string>;
  onProgress?: (progress: BatchExecutionProgress) => void;
}): Promise<BatchExecutionProgress> {
  const {
    items,
    chunkSize = CSV_BATCH_SIZE,
    perBatchTimeoutMs = DEFAULT_PER_BATCH_TIMEOUT_MS,
    signal,
    triggerBatch,
    onProgress,
  } = params;

  const chunks = chunkArray(items, chunkSize);
  const totalBatches = chunks.length;
  const totalItems = items.length;
  let processedItems = 0;
  const completedRunIds: string[] = [];
  const failedBatches: Array<{ batchIndex: number; error: string }> = [];
  let aggregatedMetrics: Record<string, number> = {};

  for (let i = 0; i < chunks.length; i++) {
    if (signal?.aborted) {
      throw new Error('Batch upload cancelled.');
    }

    const chunk = chunks[i];
    onProgress?.({
      currentBatch: i + 1,
      totalBatches,
      processedItems,
      totalItems,
      completedRunIds: [...completedRunIds],
      failedBatches: [...failedBatches],
      aggregatedMetrics: { ...aggregatedMetrics },
    });

    try {
      const runId = await triggerBatch(chunk, i + 1, totalBatches);
      const completed = await waitForWorkflowRun(runId, {
        timeoutMs: perBatchTimeoutMs,
        signal,
      });
      completedRunIds.push(runId);
      aggregatedMetrics = accumulateResultMetrics(aggregatedMetrics, completed.resultPayload);
    } catch (err) {
      if (signal?.aborted) {
        throw err;
      }
      failedBatches.push({
        batchIndex: i + 1,
        error: err instanceof Error ? err.message : 'Batch failed',
      });
    }

    processedItems += chunk.length;
    onProgress?.({
      currentBatch: i + 1,
      totalBatches,
      processedItems,
      totalItems,
      completedRunIds: [...completedRunIds],
      failedBatches: [...failedBatches],
      aggregatedMetrics: { ...aggregatedMetrics },
    });
  }

  return {
    currentBatch: totalBatches,
    totalBatches,
    processedItems,
    totalItems,
    completedRunIds,
    failedBatches,
    aggregatedMetrics,
  };
}
