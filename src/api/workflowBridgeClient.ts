import { DEFAULT_SCHOOL_ID, type WorkflowCode, USE_MOCKS } from '@/lib/supabase';

export interface WorkflowBridgeTriggerResult {
  run_id: string;
  batch_id: string;
  school_id: string;
  idempotency_key: string;
  workflow_code: WorkflowCode;
  status: string;
  data?: unknown;
}

export type Wf05EventType =
  | 'PR_SUBMITTED'
  | 'PO_APPROVED'
  | 'GRN_POSTED'
  | 'MAINTENANCE_SUBMITTED';

export async function callWorkflowBridge(
  workflowCode: WorkflowCode,
  payload: Record<string, unknown>
): Promise<WorkflowBridgeTriggerResult> {
  const response = await fetch('/api/workflows/trigger', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      workflow_code: workflowCode,
      payload: {
        school_id: DEFAULT_SCHOOL_ID,
        ...payload,
      },
    }),
  });

  const parsed = (await response.json().catch(() => ({}))) as Partial<WorkflowBridgeTriggerResult> & {
    error?: string;
  };

  if (!response.ok) {
    const dataObj =
      parsed.data && typeof parsed.data === 'object'
        ? (parsed.data as { error?: unknown; message?: unknown })
        : null;
    const upstreamMsg =
      (typeof dataObj?.error === 'string' && dataObj.error.trim()) ||
      (typeof dataObj?.message === 'string' && dataObj.message.trim()) ||
      null;
    throw new Error(
      upstreamMsg || parsed.error || `Workflow bridge ${workflowCode} failed with HTTP ${response.status}`
    );
  }

  return {
    run_id: parsed.run_id || crypto.randomUUID(),
    batch_id: parsed.batch_id || `${workflowCode}-${Date.now()}`,
    school_id: parsed.school_id || DEFAULT_SCHOOL_ID,
    idempotency_key: parsed.idempotency_key || `${workflowCode.toLowerCase()}-${crypto.randomUUID()}`,
    workflow_code: workflowCode,
    status: parsed.status || 'queued',
    data: parsed.data,
  };
}

export { USE_MOCKS };
