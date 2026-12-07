import type { WorkflowRun } from '@/api/types';
import type { WorkflowRunRow } from '@/lib/supabase';

const WORKFLOW_LABELS: Record<string, { code: WorkflowRun['workflowCode']; label: string }> = {
  WF01_FEE_IMPORT: { code: 'WF01', label: 'Fee Data Import' },
  WF02_PAYMENT_RECONCILIATION: { code: 'WF02', label: 'Bank Payment Reconciliation' },
  WF03_OUTSTANDING_ANALYSIS: { code: 'WF03', label: 'Outstanding Fee Analysis' },
  WF04_COLLECTION_REMINDER: { code: 'WF04', label: 'Collection Reminder' },
  WF05_PAYMENT_UPDATE: { code: 'WF05', label: 'Payment Update' },
  WF06_DAILY_REPORT: { code: 'WF06', label: 'Daily Collection Report' },
  WF07_GLOBAL_ERROR_HANDLER: { code: 'WF07', label: 'Exception Management Scan' },
  WF07_ERROR_HANDLER: { code: 'WF07', label: 'Exception Management' },
};

export function extractWorkflowFailureInfo(resultPayload: Record<string, unknown> | null | undefined): {
  error: string;
  failedNode: string | null;
} {
  const err =
    (typeof resultPayload?.error === 'string' && resultPayload.error) ||
    (typeof resultPayload?.message === 'string' && resultPayload.message) ||
    'Workflow execution failed.';
  const failedNode =
    typeof resultPayload?.failed_node === 'string' && resultPayload.failed_node
      ? resultPayload.failed_node
      : null;
  return { error: err, failedNode };
}

function deriveWorkflowSummary(row: WorkflowRunRow): string {
  const rp = row.result_payload;
  if (row.status === 'PENDING') return 'Queued for n8n execution...';
  if (row.status === 'RUNNING') return 'Executing in n8n...';
  if (row.status === 'FAILED') {
    const { error, failedNode } = extractWorkflowFailureInfo(rp);
    return failedNode ? `${failedNode}: ${error}` : error;
  }
  if (rp) {
    if (typeof rp.summary === 'string' && rp.summary) return rp.summary;
    if (typeof rp.message === 'string' && rp.message) return rp.message;
    if (typeof rp.executive_brief === 'string' && rp.executive_brief) {
      return rp.executive_brief.slice(0, 140);
    }
    if (typeof rp.ai_commentary === 'string' && rp.ai_commentary) {
      return rp.ai_commentary.slice(0, 140);
    }
    if (
      rp.inserted !== undefined ||
      rp.updated !== undefined ||
      rp.rejected !== undefined
    ) {
      return `Inserted: ${rp.inserted ?? 0}, Updated: ${rp.updated ?? 0}, Rejected: ${rp.rejected ?? 0}`;
    }
  }
  return 'Completed successfully.';
}

export function mapWorkflowRunRow(row: WorkflowRunRow): WorkflowRun {
  const meta = WORKFLOW_LABELS[row.workflow_name];
  const codeMatch = row.workflow_name.match(/^(WF0[1-7])/);
  const code = (meta?.code ?? codeMatch?.[1] ?? 'WF01') as WorkflowRun['workflowCode'];
  const label = meta?.label ?? row.workflow_name;

  const uiStatus: WorkflowRun['status'] =
    row.status === 'COMPLETED'
      ? 'success'
      : row.status === 'FAILED'
        ? 'failed'
        : 'running';

  const failure = row.status === 'FAILED' ? extractWorkflowFailureInfo(row.result_payload) : null;

  return {
    id: row.id,
    schoolId: row.school_id,
    workflowCode: code,
    workflowName: label,
    rawWorkflowName: row.workflow_name,
    rawStatus: row.status,
    status: uiStatus,
    referenceId: row.id.slice(0, 8).toUpperCase(),
    triggeredBy: row.triggered_by ?? 'System',
    startedAt: row.executed_at,
    completedAt: row.status === 'COMPLETED' || row.status === 'FAILED' ? row.executed_at : null,
    durationMs: null,
    errorMessage: failure
      ? failure.failedNode
        ? `${failure.error} (Node: ${failure.failedNode})`
        : failure.error
      : null,
    summary: deriveWorkflowSummary(row),
    steps: [],
    payload: row.payload ?? {},
    resultPayload: row.result_payload ?? null,
    executedAt: row.executed_at,
  };
}
