-- =============================================================================
-- Gnanova School OS — Supabase pg_net -> n8n Webhook Dispatcher Setup (Template)
-- Replace the placeholder URL and webhook secret before running in SQL Editor.
-- Never commit real webhook secrets or service keys into version control.
-- =============================================================================

CREATE SCHEMA IF NOT EXISTS private;

CREATE TABLE IF NOT EXISTS private.integration_config (
  key text PRIMARY KEY,
  value text NOT NULL
);

REVOKE ALL ON SCHEMA private FROM PUBLIC, anon, authenticated;

-- Configure your n8n webhook base URL and shared Header Auth secret:
INSERT INTO private.integration_config (key, value)
VALUES
  ('n8n_webhook_base_url', 'https://your-n8n-instance.app.n8n.cloud/webhook'),
  ('n8n_supabase_secret', 'replace-with-strong-webhook-secret')
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.trg_dispatch_workflow_to_n8n()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private'
AS $function$
DECLARE
  v_base_url TEXT;
  v_secret   TEXT;
  v_slug     TEXT;
  v_has_net  BOOLEAN;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM pg_proc p
    JOIN pg_namespace n ON p.pronamespace = n.oid
    WHERE n.nspname = 'net' AND p.proname = 'http_post'
  ) INTO v_has_net;

  IF NOT v_has_net THEN
    RETURN NEW;
  END IF;

  SELECT value INTO v_base_url FROM private.integration_config WHERE key = 'n8n_webhook_base_url';
  SELECT value INTO v_secret   FROM private.integration_config WHERE key = 'n8n_supabase_secret';

  v_slug := CASE NEW.workflow_name
    WHEN 'WF01_FEE_IMPORT'             THEN '/wf01-fee-import'
    WHEN 'WF02_PAYMENT_RECONCILIATION' THEN '/wf02-reconcile'
    WHEN 'WF03_OUTSTANDING_ANALYSIS'   THEN '/wf03-ageing'
    WHEN 'WF04_COLLECTION_REMINDER'    THEN '/wf04-reminders'
    WHEN 'WF05_PAYMENT_UPDATE'         THEN '/wf05-payment-post'
    WHEN 'WF06_DAILY_REPORT'           THEN '/wf06-daily-report'
    WHEN 'WF07_GLOBAL_ERROR_HANDLER'   THEN '/wf07-exceptions'
    ELSE NULL
  END;

  IF v_slug IS NOT NULL AND v_base_url IS NOT NULL THEN
    PERFORM net.http_post(
      url := RTRIM(v_base_url, '/') || v_slug,
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'X-Supabase-Secret', COALESCE(v_secret, '')
      ),
      body := jsonb_build_object(
        'run_id', NEW.id,
        'school_id', NEW.school_id,
        'workflow_name', NEW.workflow_name,
        'payload', NEW.payload
      )
    );
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS on_workflow_run_created ON public.workflow_runs;
CREATE TRIGGER on_workflow_run_created
  AFTER INSERT ON public.workflow_runs
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_dispatch_workflow_to_n8n();
