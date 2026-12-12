// Supabase Edge Function wrapper for /api/workflows/trigger contract
// Deploy via: supabase functions deploy workflows-trigger

const VALID_WORKFLOW_CODES = new Set([
  'WF01',
  'WF02',
  'WF03',
  'WF04',
  'WF05',
  'WF06',
  'WF07',
  'WF08',
]);

const DEFAULT_N8N_BASE_URL = 'https://manasapadavala.app.n8n.cloud/webhook/schoolos';
const DEFAULT_SCHOOL_ID = '8093153e-ab14-4768-a208-09722707e4e1';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

declare const Deno: {
  serve: (handler: (req: Request) => Promise<Response> | Response) => void;
  env: { get: (key: string) => string | undefined };
};

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method Not Allowed' }), {
      status: 405,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  try {
    const body = (await req.json()) as {
      workflow_code?: string;
      payload?: Record<string, unknown>;
    };

    const workflowCode = body.workflow_code;
    if (!workflowCode || !VALID_WORKFLOW_CODES.has(workflowCode)) {
      return new Response(
        JSON.stringify({
          status: 'failed',
          error: 'Invalid workflow_code. Expected WF01..WF08.',
        }),
        {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        }
      );
    }

    const run_id = crypto.randomUUID();
    const batch_id = `${workflowCode}-${Date.now()}`;
    const rawPayload = body.payload && typeof body.payload === 'object' ? body.payload : {};
    const school_id =
      typeof rawPayload.school_id === 'string' && rawPayload.school_id.trim()
        ? rawPayload.school_id.trim()
        : Deno.env.get('DEFAULT_SCHOOL_ID') || DEFAULT_SCHOOL_ID;
    const idempotency_key = `${workflowCode.toLowerCase()}-${crypto.randomUUID()}`;

    const n8nBaseUrl = (Deno.env.get('N8N_BASE_URL') || DEFAULT_N8N_BASE_URL).replace(/\/+$/, '');
    const secret = Deno.env.get('N8N_WEBHOOK_SECRET');
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (secret) headers['X-Webhook-Secret'] = secret;

    const upstream = await fetch(`${n8nBaseUrl}/${workflowCode}`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        ...rawPayload,
        run_id,
        batch_id,
        school_id,
        idempotency_key,
      }),
    });

    const text = await upstream.text();
    let parsed: unknown = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = { raw: text };
      }
    }

    if (!upstream.ok) {
      return new Response(
        JSON.stringify({
          run_id,
          batch_id,
          school_id,
          idempotency_key,
          status: 'failed',
          error: `n8n ${workflowCode} returned HTTP ${upstream.status}`,
          data: parsed,
        }),
        {
          status: upstream.status,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        }
      );
    }

    return new Response(
      JSON.stringify({
        accepted: true,
        run_id,
        batch_id,
        school_id,
        idempotency_key,
        workflow_code: workflowCode,
        status: 'queued',
        data: parsed,
      }),
      {
        status: 202,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      }
    );
  } catch (err) {
    return new Response(
      JSON.stringify({
        status: 'failed',
        error: err instanceof Error ? err.message : 'Unexpected edge bridge error',
      }),
      {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      }
    );
  }
});
