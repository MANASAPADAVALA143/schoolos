export const VALID_WORKFLOW_CODES = [
  'WF01',
  'WF02',
  'WF03',
  'WF04',
  'WF05',
  'WF06',
  'WF07',
  'WF08',
] as const;

export type WorkflowCode = (typeof VALID_WORKFLOW_CODES)[number];

export const DEFAULT_N8N_BASE_URL = 'https://manasapadavala.app.n8n.cloud/webhook/schoolos';
export const DEFAULT_SCHOOL_UUID = '8093153e-ab14-4768-a208-09722707e4e1';

export interface BridgeTriggerInput {
  workflow_code?: string;
  payload?: Record<string, unknown>;
}

export interface BridgeTriggerResponse {
  statusCode: number;
  body: {
    accepted?: boolean;
    run_id: string;
    batch_id: string;
    school_id: string;
    idempotency_key: string;
    workflow_code: WorkflowCode | string;
    status: 'queued' | 'accepted' | 'failed';
    n8n_status?: number;
    data?: unknown;
    error?: string;
  };
}

export function isValidWorkflowCode(code: unknown): code is WorkflowCode {
  return typeof code === 'string' && (VALID_WORKFLOW_CODES as readonly string[]).includes(code);
}

export async function dispatchWorkflowWebhook(
  input: BridgeTriggerInput,
  options?: {
    n8nBaseUrl?: string;
    defaultSchoolId?: string;
    webhookSecret?: string;
  }
): Promise<BridgeTriggerResponse> {
  const workflowCode = input.workflow_code;
  const rawPayload = input.payload && typeof input.payload === 'object' ? input.payload : {};
  const runId =
    typeof rawPayload.run_id === 'string' && rawPayload.run_id.trim().length > 0
      ? rawPayload.run_id.trim()
      : crypto.randomUUID();
  const batchId =
    typeof rawPayload.batch_id === 'string' && rawPayload.batch_id.trim().length > 0
      ? rawPayload.batch_id.trim()
      : `${String(workflowCode || 'WF')}-${Date.now()}`;
  const defaultSchool = options?.defaultSchoolId || DEFAULT_SCHOOL_UUID;
  const schoolId =
    typeof rawPayload.school_id === 'string' && rawPayload.school_id.trim().length > 0
      ? rawPayload.school_id.trim()
      : defaultSchool;

  if (!isValidWorkflowCode(workflowCode)) {
    return {
      statusCode: 400,
      body: {
        run_id: runId,
        batch_id: batchId,
        school_id: schoolId,
        idempotency_key: `invalid-${runId}`,
        workflow_code: String(workflowCode ?? ''),
        status: 'failed',
        error: `Invalid workflow_code "${String(workflowCode ?? '')}". Expected one of WF01..WF08.`,
      },
    };
  }

  const idempotencyKey =
    typeof rawPayload.idempotency_key === 'string' && rawPayload.idempotency_key.trim().length > 0
      ? rawPayload.idempotency_key.trim()
      : `${workflowCode.toLowerCase()}-${crypto.randomUUID()}`;
  const baseUrl = (options?.n8nBaseUrl || DEFAULT_N8N_BASE_URL).replace(/\/+$/, '');
  const targetUrl = `${baseUrl}/${workflowCode}`;

  const forwardedBody: Record<string, unknown> = {
    ...rawPayload,
    run_id: runId,
    batch_id: batchId,
    school_id: schoolId,
    idempotency_key: idempotencyKey,
  };

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (options?.webhookSecret) {
    headers['X-Webhook-Secret'] = options.webhookSecret;
  }

  try {
    const response = await fetch(targetUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify(forwardedBody),
    });

    const text = await response.text();
    let parsed: unknown = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = { raw: text };
      }
    }

    if (!response.ok) {
      const parsedObj =
        parsed && typeof parsed === 'object'
          ? (parsed as { error?: unknown; message?: unknown })
          : null;
      const errMsg =
        (typeof parsedObj?.error === 'string' && parsedObj.error.trim()) ||
        (typeof parsedObj?.message === 'string' && parsedObj.message.trim()) ||
        `n8n webhook ${workflowCode} returned HTTP ${response.status}`;

      return {
        statusCode: response.status >= 400 && response.status < 600 ? response.status : 502,
        body: {
          run_id: runId,
          batch_id: batchId,
          school_id: schoolId,
          idempotency_key: idempotencyKey,
          workflow_code: workflowCode,
          status: 'failed',
          n8n_status: response.status,
          data: parsed,
          error: errMsg,
        },
      };
    }

    return {
      statusCode: 202,
      body: {
        accepted: true,
        run_id: runId,
        batch_id: batchId,
        school_id: schoolId,
        idempotency_key: idempotencyKey,
        workflow_code: workflowCode,
        status: 'queued',
        n8n_status: response.status,
        data: parsed,
      },
    };
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Network error reaching n8n webhook endpoint';
    return {
      statusCode: 502,
      body: {
        run_id: runId,
        batch_id: batchId,
        school_id: schoolId,
        idempotency_key: idempotencyKey,
        workflow_code: workflowCode,
        status: 'failed',
        error: `Webhook bridge failed for ${workflowCode}: ${message}`,
      },
    };
  }
}
