import type { WorkflowRun } from '@/api/types';
import type { WorkflowRunRow } from '@/lib/supabase';

const WORKFLOW_LABELS: Record<string, { code: WorkflowRun['workflowCode']; label: string }> = {
  WF01: { code: 'WF01', label: 'Student & Fee Import' },
  WF01_FEE_IMPORT: { code: 'WF01', label: 'Student & Fee Import' },
  WF02: { code: 'WF02', label: 'Bank Statement Reconciliation' },
  WF02_PAYMENT_RECONCILIATION: { code: 'WF02', label: 'Bank Statement Reconciliation' },
  WF03: { code: 'WF03', label: 'Collection Reminder Dispatcher' },
  WF03_OUTSTANDING_ANALYSIS: { code: 'WF03', label: 'Collection Reminder Dispatcher' },
  WF04: { code: 'WF04', label: 'Vendor Invoice OCR & 3-Way Match' },
  WF04_COLLECTION_REMINDER: { code: 'WF04', label: 'Vendor Invoice OCR & 3-Way Match' },
  WF05: { code: 'WF05', label: 'Cross-Module Approval & Exception Router' },
  WF05_PAYMENT_UPDATE: { code: 'WF05', label: 'Cross-Module Approval & Exception Router' },
  WF06: { code: 'WF06', label: 'Daily Ageing, Fleet Expiry & Executive Digest' },
  WF06_DAILY_REPORT: { code: 'WF06', label: 'Daily Ageing, Fleet Expiry & Executive Digest' },
  WF07: { code: 'WF07', label: 'Global Error & Exception Watchdog' },
  WF07_GLOBAL_ERROR_HANDLER: { code: 'WF07', label: 'Global Error & Exception Watchdog' },
  WF07_ERROR_HANDLER: { code: 'WF07', label: 'Global Error & Exception Watchdog' },
  WF08: { code: 'WF08', label: 'AI Reconciliation Categorizer' },
  WF08_AI_RECONCILIATION: { code: 'WF08', label: 'AI Reconciliation Categorizer' },
};

export function extractWorkflowFailureInfo(
  resultPayload: Record<string, unknown> | null | undefined,
  explicitError?: string | null
): {
  error: string;
  failedNode: string | null;
} {
  const err =
    (typeof explicitError === 'string' && explicitError.trim()) ||
    (typeof resultPayload?.error === 'string' && resultPayload.error) ||
    (typeof resultPayload?.message === 'string' && resultPayload.message) ||
    'Workflow execution failed.';
  const failedNode =
    typeof resultPayload?.failed_node === 'string' && resultPayload.failed_node
      ? resultPayload.failed_node
      : null;
  return { error: err, failedNode };
}

export function normalizeWorkflowStatus(
  status?: string | null
): { uiStatus: WorkflowRun['status']; rawStatus: 'PENDING' | 'RUNNING' | 'COMPLETED' | 'FAILED' } {
  const lower = (status ?? 'queued').toLowerCase();
  if (lower === 'completed' || lower === 'succeeded' || lower === 'success') {
    return { uiStatus: 'success', rawStatus: 'COMPLETED' };
  }
  if (lower === 'failed' || lower === 'error' || lower === 'timed_out') {
    return { uiStatus: 'failed', rawStatus: 'FAILED' };
  }
  if (lower === 'running') {
    return { uiStatus: 'running', rawStatus: 'RUNNING' };
  }
  return { uiStatus: 'running', rawStatus: 'PENDING' };
}

export function deriveWorkflowSummary(row: WorkflowRunRow): string {
  const summaryObj = (row.output_summary ?? row.result_payload) as Record<string, unknown> | null;
  const { uiStatus, rawStatus } = normalizeWorkflowStatus(row.status);
  if (rawStatus === 'PENDING') return 'Queued for n8n execution...';
  if (uiStatus === 'running') return 'Executing in n8n...';
  if (uiStatus === 'failed') {
    const { error, failedNode } = extractWorkflowFailureInfo(summaryObj, row.error_message);
    return failedNode ? `${failedNode}: ${error}` : error;
  }
  if (summaryObj) {
    if (typeof summaryObj.summary === 'string' && summaryObj.summary) return summaryObj.summary;
    if (typeof summaryObj.message === 'string' && summaryObj.message) return summaryObj.message;
    const digest = summaryObj.executive_digest ?? summaryObj.digest_bullets;
    if (Array.isArray(digest) && digest.length > 0) {
      return String(digest[0]);
    }
    if (typeof summaryObj.executive_brief === 'string' && summaryObj.executive_brief) {
      return summaryObj.executive_brief.slice(0, 140);
    }
    if (summaryObj.sent_mock !== undefined) {
      return `Sent: ${summaryObj.sent_mock ?? 0}, Skipped (no consent): ${summaryObj.skipped_no_consent ?? 0}, Cooldown: ${summaryObj.skipped_cooldown ?? 0}`;
    }
    if (summaryObj.categories && typeof summaryObj.categories === 'object') {
      const cats = summaryObj.categories as Record<string, unknown>;
      return `Exact: ${cats.EXACT_MATCH ?? 0}, Likely: ${cats.NEEDS_REVIEW_LIKELY_MATCH ?? 0}, Verify: ${cats.NEEDS_REVIEW_VERIFY_SENDER ?? 0}, High Risk: ${cats.NEEDS_REVIEW_HIGH_RISK ?? 0}, Unmatched: ${cats.UNMATCHED ?? 0}`;
    }
    if (
      summaryObj.inserted !== undefined ||
      summaryObj.updated !== undefined ||
      summaryObj.rejected !== undefined
    ) {
      return `Inserted: ${summaryObj.inserted ?? 0}, Updated: ${summaryObj.updated ?? 0}, Rejected: ${summaryObj.rejected ?? 0}`;
    }
  }
  return 'Completed successfully.';
}

export function mapWorkflowRunRow(row: WorkflowRunRow): WorkflowRun {
  const rawName = row.workflow_code || row.workflow_name;
  const meta = WORKFLOW_LABELS[rawName] ?? WORKFLOW_LABELS[row.workflow_name];
  const codeMatch = rawName.match(/^(WF0[1-8])/);
  const code = (meta?.code ?? codeMatch?.[1] ?? 'WF01') as WorkflowRun['workflowCode'];
  const label = meta?.label ?? row.workflow_name;

  const { uiStatus, rawStatus } = normalizeWorkflowStatus(row.status);
  const outputObj = (row.output_summary ?? row.result_payload ?? null) as Record<string, unknown> | null;
  const failure =
    uiStatus === 'failed' ? extractWorkflowFailureInfo(outputObj, row.error_message) : null;

  const startedAt = row.started_at || row.executed_at || new Date().toISOString();
  const completedAt =
    row.finished_at ??
    row.completed_at ??
    (uiStatus === 'success' || uiStatus === 'failed' ? startedAt : null);

  let durationMs = row.duration_ms ?? null;
  if (durationMs == null && startedAt && completedAt) {
    const diff = new Date(completedAt).getTime() - new Date(startedAt).getTime();
    if (Number.isFinite(diff) && diff >= 0) {
      durationMs = diff;
    }
  }

  return {
    id: row.id,
    schoolId: row.school_id,
    workflowCode: code,
    workflowName: label,
    rawWorkflowName: row.workflow_name,
    rawStatus,
    status: uiStatus,
    referenceId: row.batch_id || row.idempotency_key || row.id.slice(0, 8).toUpperCase(),
    triggeredBy: row.triggered_by ?? 'n8n Bridge',
    startedAt,
    completedAt,
    durationMs,
    errorMessage: failure
      ? failure.failedNode
        ? `${failure.error} (Node: ${failure.failedNode})`
        : failure.error
      : null,
    summary: deriveWorkflowSummary(row),
    steps: [],
    payload: (row.input_payload ?? row.payload ?? {}) as Record<string, unknown>,
    resultPayload: outputObj,
    outputSummary: outputObj,
    executedAt: startedAt,
  };
}
