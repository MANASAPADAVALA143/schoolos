import {
  DEFAULT_N8N_BASE_URL,
  DEFAULT_SCHOOL_UUID,
  dispatchWorkflowWebhook,
  type BridgeTriggerInput,
} from '../../server/workflowBridge';

interface NodeLikeRequest {
  method?: string;
  body?: unknown;
  on?: (event: string, cb: (chunk?: unknown) => void) => void;
}

interface NodeLikeResponse {
  statusCode: number;
  setHeader: (name: string, value: string) => void;
  end: (body?: string) => void;
}

async function readBody(req: NodeLikeRequest): Promise<BridgeTriggerInput> {
  if (req.body && typeof req.body === 'object') {
    return req.body as BridgeTriggerInput;
  }
  if (typeof req.body === 'string') {
    return JSON.parse(req.body) as BridgeTriggerInput;
  }
  if (!req.on) return {};

  const chunks: string[] = [];
  await new Promise<void>((resolve, reject) => {
    req.on?.('data', (chunk) => chunks.push(String(chunk ?? '')));
    req.on?.('end', () => resolve());
    req.on?.('error', (err) => reject(err));
  });
  const raw = chunks.join('');
  return raw ? (JSON.parse(raw) as BridgeTriggerInput) : {};
}

export default async function handler(req: NodeLikeRequest, res: NodeLikeResponse) {
  res.setHeader('Content-Type', 'application/json');

  if (req.method !== 'POST') {
    res.statusCode = 405;
    res.end(JSON.stringify({ error: 'Method Not Allowed. Use POST.' }));
    return;
  }

  try {
    const input = await readBody(req);
    const result = await dispatchWorkflowWebhook(input, {
      n8nBaseUrl: process.env.N8N_BASE_URL || DEFAULT_N8N_BASE_URL,
      defaultSchoolId: process.env.VITE_DEFAULT_SCHOOL_ID || DEFAULT_SCHOOL_UUID,
      webhookSecret: process.env.N8N_WEBHOOK_SECRET,
    });

    res.statusCode = result.statusCode;
    res.end(JSON.stringify(result.body));
  } catch (err) {
    res.statusCode = 400;
    res.end(
      JSON.stringify({
        status: 'failed',
        error: err instanceof Error ? err.message : 'Invalid JSON request body',
      })
    );
  }
}
